/**
 * Picks the flight on the title screen: a red giant early in a run, with a moment where the best line beats the obvious
 * one by a lot and the alternatives spread out well. Writes src/ui/opening.json. Run: node scripts/opening.ts
 */
import { writeFileSync } from 'node:fs'
import { ahead } from '../src/sim/analyst.ts'
import { Pilot } from '../src/sim/pilot.ts'
import { encode } from '../src/sim/replay.ts'
import { FORK, Run } from '../src/sim/run.ts'
import { kindAt } from '../src/sim/systems.ts'

let best = { score: 0, code: '', next: '', fork: null as object | null, note: '' }
for (let seed = 1; seed < 70; seed++) {
  if (kindAt(seed, 1) !== 'giant') continue
  const run = new Run(seed), pilot = new Pilot()
  let seen = 0
  while (run.phase !== 'over' && run.depth < 2 && run.time < 40) {
    const events = run.step(pilot.input(run))
    if (run.depth !== 1 || run.phase !== 'flying') continue
    // Sample the first few seconds of the giant, when most of the suns are still up.
    if (++seen % 60 && !events.some(e => e.type === 'catch')) continue
    if (run.time < 1.2 || run.time > 9 || run.wake.length < 45) continue
    const f = ahead(seed, run.log, 14, 24)
    if (!f.gain || f.options.length < 12 || f.yours < 250 || f.held < 6) continue
    // Spread: how widely the ends of the lines are scattered, and how far they stay in view on the left and centre.
    const ends = f.options.map(o => ({ x: o.path[o.path.length - 2], y: o.path[o.path.length - 1] })), mx = ends.reduce((n, e) => n + e.x, 0) / ends.length, my = ends.reduce((n, e) => n + e.y, 0) / ends.length
    const spread = Math.sqrt(ends.reduce((n, e) => n + (e.x - mx) ** 2 + (e.y - my) ** 2, 0) / ends.length)
    const inView = f.options.flatMap(o => o.path).filter((v, i) => i % 2 && Math.abs(v) < 350).length / f.options.flatMap(o => o.path).length * 2
    // The two labels need room between them, clear of the words on the left.
    const tip = (p: number[]) => ({ x: p[p.length - 2], y: p[p.length - 1] }), a = tip(f.mine), b = tip(f.options.find(o => o.best)!.path)
    if (Math.hypot(a.x - b.x, a.y - b.y) < 130 || Math.abs(a.y) > 330 || Math.abs(b.y) > 330 || Math.min(a.x, b.x) < -320) continue
    const score = Math.min(4, f.theirs / Math.max(1, f.yours)) * spread * inView * inView * (f.held >= 6 ? 1.3 : .6) * Math.min(1.5, .5 + f.theirSuns / 5) * (Math.hypot(run.ship.x, run.ship.y) < 330 ? 1 : .4)
    if (score > best.score) best = { score, code: encode(seed, run.log), next: encode(seed, f.log.filter(s => s !== FORK)), fork: { ...f, log: [] }, note: `seed ${seed} at ${run.time.toFixed(1)}s: ${f.yours} against ${f.theirs}, ${f.options.length} lines, held ${f.held}/${f.flights}` }
  }
}
console.log(best.note)
writeFileSync(new URL('../src/ui/opening.json', import.meta.url), JSON.stringify({ code: best.code, next: best.next, fork: best.fork }) + '\n')
