// Lighthouse through a Playwright-launched Chromium: chrome-launcher cannot spawn Chrome on this machine.
// Usage: npm run preview (port 4174), then: node scripts/lighthouse.mjs [url]
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright'

const url = process.argv[2] ?? 'http://127.0.0.1:4174/'
const browser = await chromium.launch({channel: 'chromium', args: ['--remote-debugging-port=9333', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
const r = spawnSync('npx', ['--yes', 'lighthouse@12.8.2', url, '--port=9333', '--only-categories=performance,accessibility,best-practices',
  '--output=json', '--output=html', '--output-path=qa/lighthouse', '--quiet'], {stdio: 'inherit', shell: true})
await browser.close()
process.exit(r.status ?? 1)
