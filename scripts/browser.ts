// Drives the built page the way a player would, in Chromium and WebKit at desktop and phone size.
// npm run build && node scripts/browser.ts [folder for screenshots]
import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium, webkit, devices, type Page } from 'playwright'
import { autoplay } from '../src/sim/pilot.ts'
import { encode, fingerprint } from '../src/sim/replay.ts'

const out = process.argv[2] ?? 'output/browser'; mkdirSync(out, { recursive: true })
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const server = createServer((q, r) => {
  const path = q.url!.split('?')[0]
  try { const body = readFileSync(join('dist', path === '/' ? 'index.html' : path)); r.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/html' }).end(body) } catch { r.writeHead(404).end() }
})
await new Promise<void>(done => { server.listen(0, '127.0.0.1', done) })
const { port } = server.address() as { port: number }, base = `http://127.0.0.1:${port}/`

const flight = autoplay(95028, 90), tape = encode(flight.seed, flight.log), expected = fingerprint(flight)
let failures = 0
const check = (what: string, got: unknown, want: unknown): void => {
  const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failures++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok ? '' : `, wanted ${JSON.stringify(want)}`}`)
}
const mode = (p: Page): Promise<string> => p.evaluate(() => (window as unknown as { solarDrift: { mode: string } }).solarDrift.mode)
const layout = async (p: Page, where: string): Promise<void> => {
  check(`${where}, sideways scroll in px`, await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  check(`${where}, buttons under 44 px`, await p.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.id)), [])
}

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } : {})
  for (const size of ['desktop', 'phone'] as const) {
    const name = `${engine.name()}-${size}`, errors: string[] = []
    console.log(name)
    const context = await browser.newContext(size === 'desktop' ? { viewport: { width: 1440, height: 900 } } : { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
    const page = await context.newPage(); page.setDefaultTimeout(60_000)
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    const shot = (what: string): Promise<unknown> => page.screenshot({ path: `${out}/${name}-${what}.png`, timeout: 90_000 })
    try {
      await page.goto(base); await page.waitForTimeout(3000); await shot('title')
      check('body type', await page.evaluate(() => getComputedStyle(document.body).fontFamily.replace(/["']/g, '').startsWith('Drift Text') && document.fonts.check("17px 'Drift Text'")), true)
      check('opens on', await mode(page), 'title'); await layout(page, 'title')
      await page.click('#fly')
      if (size === 'phone') { await page.locator('#pad-right').hover(); await page.mouse.down() } else await page.keyboard.down('ArrowRight')
      await page.waitForFunction(() => (window as unknown as { solarDrift: { run: { total: number } } }).solarDrift.run.total > .6); await page.mouse.up(); await page.keyboard.up('ArrowRight'); await shot('flight'); await layout(page, 'flight')
      await page.click('#pause'); await page.click('#quit'); check('ending an empty run goes home', await mode(page), 'title')
      await page.goto('about:blank'); await page.goto(`${base}#r=${tape}`)
      await page.waitForFunction(() => document.body.dataset.fingerprint)
      check('shared flight re-flies to the bits Node gets', await page.evaluate(() => document.body.dataset.fingerprint), expected)
      await page.click('#fly-other'); check('shared link opens', await mode(page), 'watch')
      await page.locator('#seek').evaluate((s: HTMLInputElement, at) => { s.value = String(at); s.dispatchEvent(new Event('input')) }, Math.floor(flight.log.length * .4))
      await layout(page, 'replay'); await shot('replay')
      await page.click('#take'); check('take over from a replay', await mode(page), 'run')
      await page.click('#pause'); await page.click('#quit'); check('ending a run with light shows it', await mode(page), 'result'); await layout(page, 'result'); await shot('result')
    } catch (e) { check('finished', (e as Error).message.split('\n')[0], ''); await shot('failed').catch(() => 0) }
    check('console errors', errors, []); await context.close()
  }
  await browser.close()
}
server.close()
console.log(failures ? `${failures} failed` : 'all passed'); process.exitCode = failures ? 1 : 0
