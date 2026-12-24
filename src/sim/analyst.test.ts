import { describe, expect, it } from 'vitest'
import opening from '../ui/opening.json'
import { HandPilot, ahead, moments, search, type Fork } from './analyst.ts'
import { Pilot, autoplay } from './pilot.ts'
import { decode, encode, fingerprint, refly } from './replay.ts'
import { FORK, Run } from './run.ts'

describe('copying a run', () => {
  it('flies on exactly like the original and leaves it alone', () => {
    for (const cut of [200, 900, 2400]) {
      const whole = autoplay(77, 90), a = refly(77, whole.log, cut), b = a.clone(), before = fingerprint(a)
      for (const s of whole.log.slice(cut)) b.step(s)
      expect(fingerprint(b)).toBe(fingerprint(whole))
      expect(fingerprint(a)).toBe(before)
    }
  })
})

describe('the line you missed', () => {
  // A clumsy player, so there is something to find.
  const run = new Run(104729), pilot = new HandPilot({ lag: 3, sway: .2, keys: true, vague: 6 }, 5)
  while (run.phase !== 'over' && run.depth < 2) run.step(pilot.input(run))
  const { found, ends } = moments(run.seed, run.log), forks = found.filter(m => m.depth < 2).map(m => search(m, ends[m.depth], 10)), hits = forks.filter(f => f.gain > 0)

  it('finds something to improve in a clumsy run', () => { expect(hits.length).toBeGreaterThan(0) })
  it('gives a tape that earns what it says when flown cold', () => {
    for (const f of hits) {
      const tape = decode(encode(run.seed, f.log))!, again = refly(tape.seed, tape.log), mine = ends[f.depth]
      expect(again.splits[f.depth].light - mine.split.light).toBe(f.gain)
      expect(again.splits[f.depth].suns).toBeGreaterThanOrEqual(mine.split.suns)
      expect(again.splits[f.depth].seconds).toBeLessThanOrEqual(mine.time + 1 / 60)
    }
  })
  it('shares every input with the original up to the fork', () => {
    for (const f of hits) expect(f.log.slice(0, f.at)).toEqual(run.log.slice(0, f.at))
  })
  it('never claims a gain it did not fly', () => {
    for (const f of forks) if (!f.gain) { expect(f.log).toEqual([]); expect(f.options.every(o => !o.best)).toBe(true) }
  })
  it('marks a taken-over tape without changing the flight', () => {
    const plain = autoplay(12, 30), marked = [...plain.log.slice(0, 500), FORK, ...plain.log.slice(500)]
    expect(fingerprint(refly(12, marked))).toBe(fingerprint(plain))
    expect(decode(encode(12, marked))!.log).toEqual(marked)
  })
})

describe('the opening screen', () => {
  it('shows a fork the current simulation still produces', () => {
    const tape = decode(opening.code)!, shown = opening.fork as Fork, now = ahead(tape.seed, tape.log, 14, 24)
    expect([now.yours, now.theirs, now.theirSuns, now.options.length]).toEqual([shown.yours, shown.theirs, shown.theirSuns, shown.options.length])
    const next = decode(opening.next)!
    expect(next.log.slice(0, tape.log.length)).toEqual(tape.log)
    const pilot = new Pilot(); expect(pilot.plans(refly(tape.seed, tape.log)).length).toBeGreaterThan(8)
  })
})
