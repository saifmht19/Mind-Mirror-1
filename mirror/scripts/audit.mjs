// Performance + accessibility audit with Playwright's headless shell (Lighthouse cannot launch Chrome here).
// Usage: npm run preview (port 4174), then: node scripts/audit.mjs
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {chromium} from 'playwright'

const require = createRequire(import.meta.url)
const axe = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const base = process.argv[2] ?? 'http://127.0.0.1:4174'
const browser = await chromium.launch({args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
const views = [['launcher', '/'], ['stage', '/?scene=refund&turn=5&still=1'], ['compare', '/?scene=refund&turn=7&still=1&overlay=compare'], ['taxonomy', '/?scene=end-chat&turn=7&still=1&overlay=taxonomy']]
for (const [name, path] of views) {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}})
  await page.addInitScript(() => {
    const w = window; w.__perf = {lcp: 0, cls: 0, tbt: 0}
    new PerformanceObserver(l => { for (const e of l.getEntries()) w.__perf.lcp = e.startTime }).observe({type: 'largest-contentful-paint', buffered: true})
    new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) w.__perf.cls += e.value }).observe({type: 'layout-shift', buffered: true})
    new PerformanceObserver(l => { for (const e of l.getEntries()) w.__perf.tbt += Math.max(0, e.duration - 50) }).observe({type: 'longtask', buffered: true})
  })
  await page.goto(base + path, {waitUntil: 'load'})
  await page.waitForTimeout(4000)
  const perf = await page.evaluate(() => ({...window.__perf, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0, fps: window.__mirrorStats?.fps ?? null}))
  await page.addScriptTag({content: axe})
  const res = await page.evaluate(async () => await window.axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'best-practice']}))
  const v = res.violations.map(x => `${x.id}(${x.impact}) x${x.nodes.length}: ${x.nodes[0]?.target}`)
  console.log(`${name.padEnd(9)} FCP ${perf.fcp.toFixed(0)}ms  LCP ${perf.lcp.toFixed(0)}ms  CLS ${perf.cls.toFixed(3)}  TBT ${perf.tbt.toFixed(0)}ms  fps(swiftshader) ${perf.fps}  axe passes ${res.passes.length} violations ${res.violations.length}`)
  v.forEach(x => console.log('   ', x))
  await page.close()
}
await browser.close()
