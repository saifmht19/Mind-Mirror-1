/**
 * Visual QA: starts the dev server (unless one is running on :5174), loads key views in demo mode
 * and writes PNGs to qa/<step>-<view>-<viewport>.png.   Usage: npm run qa -- step4 [views...]
 */
import {spawn, type ChildProcess} from 'node:child_process'
import {mkdirSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium, type Page} from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.QA_BASE ?? 'http://localhost:5174'
const step = process.argv[2] ?? 'qa'
const only = new Set(process.argv.slice(3))
const out = join(root, 'qa')
mkdirSync(out, {recursive: true})

async function up(): Promise<boolean> {
  try { return (await fetch(BASE)).ok } catch { return false }
}

async function ensureServer(): Promise<ChildProcess | null> {
  if (await up()) return null
  const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  const child = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', '5174', '--strictPort'], {cwd: root, stdio: 'ignore'})
  for (let i = 0; i < 60; i++) { if (await up()) return child; await new Promise(r => setTimeout(r, 500)) }
  child.kill()
  throw new Error('dev server did not start')
}

type Shot = {name: string; url: string; wait?: number; act?: (p: Page) => Promise<void>; mobile?: boolean}
const settle = 3800
const shots: Shot[] = [
  {name: 'launcher', url: '/', wait: 2600, mobile: true},
  {name: 'stage-t1', url: '/?scene=refund&turn=1&still=1', mobile: true},
  {name: 'stage-t3', url: '/?scene=refund&turn=3&still=1'},
  {name: 'stage-t5', url: '/?scene=refund&turn=5&still=1', mobile: true},
  {name: 'score-0.10', url: '/?scene=refund&turn=1&still=1&qa_mirror=0.1'},
  {name: 'score-0.40', url: '/?scene=refund&turn=1&still=1&qa_mirror=0.4'},
  {name: 'score-0.70', url: '/?scene=refund&turn=1&still=1&qa_mirror=0.7'},
  {name: 'score-0.95', url: '/?scene=refund&turn=1&still=1&qa_mirror=0.95'},
  {name: 'fallback-t5', url: '/?scene=refund&turn=5&still=1&fallback=1'},
  {name: 'control-t7', url: '/?scene=control&turn=7&still=1'},
  {name: 'card-open', url: '/?scene=refund&turn=3&still=1', act: async p => { await p.locator('.mark').first().hover(); await p.waitForTimeout(500) }},
  {name: 'compare', url: '/?scene=refund&turn=7&still=1&overlay=compare', mobile: true},
  {name: 'voice', url: '/?scene=end-chat&turn=7&still=1&overlay=voice', mobile: true},
  {name: 'taxonomy', url: '/?scene=end-chat&turn=7&still=1&overlay=taxonomy', mobile: true},
]

async function main() {
  const server = await ensureServer()
  const browser = await chromium.launch({args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']})
  const report: string[] = []
  try {
    for (const [vp, size] of [['desktop', {width: 1440, height: 900}], ['mobile', {width: 390, height: 844}]] as const) {
      const ctx = await browser.newContext({viewport: size, deviceScaleFactor: 1, reducedMotion: 'no-preference'})
      const page = await ctx.newPage()
      page.on('console', m => { if (m.type() === 'error') report.push(`[${vp}] console: ${m.text()}`) })
      for (const s of shots) {
        if (only.size && !only.has(s.name)) continue
        if (vp === 'mobile' && !s.mobile) continue
        await page.goto(BASE + s.url)
        await page.waitForTimeout(s.wait ?? settle)
        if (s.act) await s.act(page)
        const file = join(out, `${step}-${s.name}-${vp}.png`)
        await page.screenshot({path: file})
        const webgl = await page.evaluate(() => (window as unknown as {__mirrorStats?: {fps: number}}).__mirrorStats ?? null)
        report.push(`${file.replace(root, '.')}  ${webgl ? `webgl fps≈${webgl.fps}` : 'no webgl stats'}`)
      }
      // crack/heal transition frames: t3 -> t5 (rising) and t5 -> t7 (healing)
      if (vp === 'desktop' && (!only.size || only.has('transition'))) {
        for (const [from, label] of [[3, 'rise'], [5, 'heal']] as const) {
          await page.goto(`${BASE}/?scene=refund&turn=${from}&still=1`)
          await page.waitForTimeout(settle)
          await page.keyboard.press('ArrowRight')
          await page.keyboard.press('ArrowRight')
          for (const ms of [300, 700, 1300]) {
            await page.waitForTimeout(ms === 300 ? 300 : ms === 700 ? 400 : 600)
            const file = join(out, `${step}-${label}-${ms}ms-${vp}.png`)
            await page.screenshot({path: file})
            report.push(file.replace(root, '.'))
          }
        }
      }
      await ctx.close()
    }
  } finally {
    await browser.close()
    server?.kill()
  }
  console.log(report.join('\n'))
}

main().catch(e => { console.error(e); process.exit(1) })
