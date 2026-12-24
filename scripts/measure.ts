/**
 * How often does the search find a better line, by how much, and could a person fly it?
 * Run: node scripts/measure.ts [seeds]. It flies synthetic players of three strengths and analyses every run.
 */
import { HandPilot, moments, search, type Hands } from '../src/sim/analyst.ts'
import { encode, decode, refly } from '../src/sim/replay.ts'
import { Run } from '../src/sim/run.ts'

const seeds = Number(process.argv[2] ?? 20), tries = 16
const players: Record<string, Hands> = {
  'beginner: 0.15 s late, 20% off, keys, picks among 4 plans': { lag: 9, sway: .2, keys: true, vague: 4 },
  'practised: 0.1 s late, 15% off, keys, picks among 3 plans': { lag: 6, sway: .15, keys: true, vague: 3 },
  'autopilot: exact, always its first plan': { lag: 0, sway: 0, keys: false, vague: 1 },
}
const mid = (a: number[]) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0
for (const [name, hands] of Object.entries(players)) {
  const light: number[] = [], share: number[] = [], held: number[] = [], cpu: number[] = []
  let runs = 0, any = 0, spots = 0, better = 0, wrong = 0
  for (let s = 1; s <= seeds; s++) {
    const run = new Run(s * 104729), pilot = new HandPilot(hands, s)
    while (run.phase !== 'over' && run.total < 400) run.step(pilot.input(run))
    const t0 = process.cpuUsage(), { found, ends } = moments(run.seed, run.log), forks = found.map(m => search(m, ends[m.depth], tries))
    cpu.push((process.cpuUsage(t0).user) / 1000)
    runs++; light.push(run.light); spots += forks.length
    const hits = forks.filter(f => f.gain > 0); better += hits.length
    const top = hits.sort((a, b) => b.gain - a.gain)[0]
    if (!top) continue
    any++; share.push(top.gain / Math.max(1, run.light)); held.push(top.held / top.flights)
    // The claim itself: decode the tape, fly it cold, and compare the system total with the original.
    for (const f of hits) {
      const tape = decode(encode(run.seed, f.log))!, again = refly(tape.seed, tape.log), mine = ends[f.depth]
      if (!(again.splits[f.depth].light - mine.splits[f.depth].light === f.gain && again.splits[f.depth].suns >= mine.split.suns && again.splits[f.depth].seconds <= mine.time + 1 / 60)) wrong++
    }
  }
  console.log(`${name}\n  runs ${runs}, median light ${mid(light)}, runs with a better line ${any}, moments ${spots}, with a better line ${better} (${Math.round(100 * better / spots)}%), tapes that did not reproduce ${wrong}\n  biggest miss, median ${Math.round(100 * mid(share))}% of the run's light, still beaten with shaky hands in ${Math.round(100 * held.reduce((a, b) => a + b, 0) / Math.max(1, held.length))}% of flights, analysis ${Math.round(mid(cpu))} ms CPU per run`)
}
