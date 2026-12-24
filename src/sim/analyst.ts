import { rng } from './det.ts'
import { Pilot, type Plan } from './pilot.ts'
import { FORK, NEUTRAL, PICK, Run, symbol } from './run.ts'

/** How a set of hands differs from the autopilot: late, imprecise, and usually on a keyboard. */
export interface Hands {
  /** Input steps between seeing and doing, 60 to the second. */
  lag: number
  /** Size of the slow error in steering, as a fraction of full rudder. */
  sway: number
  /** Keys only have three positions. */
  keys: boolean
  /** Picks among this many of the best plans instead of always taking the first. */
  vague: number
}
/** Used to test whether a suggested line needs perfect flying: a tenth of a second late, 15% off, on a keyboard. */
export const SHAKY: Hands = { lag: 6, sway: .15, keys: true, vague: 1 }

/** The autopilot flown through somebody's hands. */
export class HandPilot {
  private readonly pilot: Pilot
  private readonly random: () => number
  private readonly hands: Hands
  private readonly queue: number[] = []
  private drift = 0
  private goal = 0
  private n = 0
  private seen = ''
  constructor(hands: Hands, seed: number, first: Plan | null = null) { this.hands = hands; this.random = rng(seed); this.pilot = new Pilot(first) }
  input(run: Run): number {
    const h = this.hands
    if (run.phase === 'draft') { this.queue.length = 0; return this.pilot.input(run) }
    const key = `${run.depth}/${run.system.bodies.length}`
    if (h.vague > 1 && key !== this.seen) { this.seen = key; const plans = this.pilot.plans(run).slice(0, h.vague); if (plans.length) this.pilot.take(plans[Math.floor(this.random() * plans.length)], run) }
    let want = this.pilot.input(run)
    // Hands that know the ship lead it a little, so lag is only felt when the plan changes.
    this.queue.push(want)
    if (this.queue.length > h.lag) want = this.queue.shift()!
    if (this.n++ % 24 === 0) this.goal = (this.random() * 2 - 1) * h.sway
    this.drift += (this.goal - this.drift) * .1
    const surge = want >= 9
    let turn = (want % 9 - 4) / 4 + this.drift
    // Tapping a key at the right rate holds a gentle turn; the pattern repeats every eight steps.
    if (h.keys) turn = Math.abs(turn) > (this.n % 8 + .5) / 8 ? Math.sign(turn) : 0
    const out = symbol(turn, surge)
    return run.phase === 'ready' && out === NEUTRAL ? symbol(1, false) : out
  }
}

export interface Option { path: number[]; light: number; suns: number; best: boolean }
/** One moment in a run, and what could have been flown from it. */
export interface Fork {
  depth: number
  /** Where in the log the lines part, and when: seconds into the system and into the run. */
  at: number; time: number; total: number
  /** What you made between this moment and leaving the system, and the suns you took doing it. */
  yours: number; yourSuns: number
  /** Light the best line makes in the same seconds, and by how much it beats yours. Zero gain means nothing did. */
  theirs: number; theirSuns: number; gain: number
  /** The best line as a whole run: your inputs up to the fork, then its own. */
  log: number[]
  /** Your own line from here to its first catch, and every other line that was flown. */
  mine: number[]; options: Option[]
  tried: number
  /** Of the shaky flights of this line, how many still beat you. */
  held: number; flights: number
}

/** Moments when a new line begins: launching, and just after a loop closes or a wake is lost. */
export interface Moment { depth: number; at: number; run: Run }
export function moments(seed: number, log: readonly number[]): { found: Moment[]; ends: Run[] } {
  const run = new Run(seed), found: Moment[] = [], ends: Run[] = []
  let depth = -1
  for (let i = 0; i < log.length; i++) {
    if (run.phase === 'ready' && run.depth !== depth) { depth = run.depth; found.push({ depth, at: run.log.length, run: run.clone() }) }
    const last = log[i] >= PICK && log[i] !== FORK, events = run.step(log[i])
    if (last) continue
    if (events.some(e => e.type === 'clear' || e.type === 'over')) ends[run.depth] = run.clone()
    else if (events.some(e => e.type === 'catch' || e.type === 'empty' || e.type === 'hit' || e.type === 'swallowed')) found.push({ depth: run.depth, at: run.log.length, run: run.clone() })
  }
  if (!ends[run.depth]) ends[run.depth] = run.clone()
  return { found, ends }
}

/** Flies on from a copy of a run until a moment in the same system. The original is not touched. */
function fly(from: Run, pilot: { input(run: Run): number }, until: number): Run {
  const run = from.clone()
  while ((run.phase === 'flying' || run.phase === 'ready') && run.depth === from.depth && run.time < until) run.step(pilot.input(run))
  return run
}
/** The line a run flew from an index in its path until its next catch, or seven seconds. Every second sample. */
function firstLine(run: Run, depth: number, from: number, time: number): number[] {
  const next = run.catches.find(c => c.depth === depth && c.time > time), path = run.paths[depth], out: number[] = []
  const stop = Math.min(path.length, next ? Math.ceil(next.time * 30) * 3 : from + 7 * 90)
  for (let i = from; i + 2 < stop; i += 6) out.push(Math.round(path[i]), Math.round(path[i + 1]))
  if (stop >= 3 && stop > from) out.push(Math.round(path[stop - 3]), Math.round(path[stop - 2]))
  return out
}

/**
 * Looks for a better line from one moment. Each candidate starts from the exact state you were in and is flown through
 * the same simulation with the same inputs a player has, for no longer than you took. It counts only if it makes more
 * light with at least as many suns. So a gain is not an estimate: the log that earned it is in the answer.
 */
export function search(m: Moment, end: Run, tries: number): Fork {
  const { run } = m, until = end.time, before = run.split.light, sunsBefore = run.split.suns, from = run.paths[m.depth].length
  const yours = end.split.light - before, yourSuns = end.split.suns - sunsBefore
  const plans = new Pilot().plans(run).slice(0, tries), options: Option[] = []
  let best: Run | null = null, chosen: Plan | null = null, theirs = yours
  for (const plan of plans) {
    const alt = fly(run, new Pilot(plan), until), light = alt.split.light - before, suns = alt.split.suns - sunsBefore
    options.push({ path: firstLine(alt, m.depth, from, run.time), light, suns, best: false })
    if (light > theirs && suns >= yourSuns) { theirs = light; best = alt; chosen = plan; for (const o of options) o.best = false; options[options.length - 1].best = true }
  }
  const fork: Fork = {
    depth: m.depth, at: m.at, time: run.time, total: run.total, yours, yourSuns, theirs, theirSuns: best ? best.split.suns - sunsBefore : yourSuns, gain: theirs - yours,
    log: best && chosen ? [...run.log, ...(run.log.length ? [FORK] : []), ...best.log.slice(run.log.length)] : [], mine: firstLine(end, m.depth, from, run.time), options, tried: plans.length, held: 0, flights: 0,
  }
  if (chosen) firm(m, end, fork, chosen)
  return fork
}

const FLIGHTS = 8
/** Flies the chosen line again with shaky hands and counts how often it still beats yours. */
function firm(m: Moment, end: Run, fork: Fork, plan: Plan): void {
  const before = m.run.split.light
  for (let i = 0; i < FLIGHTS; i++) {
    const alt = fly(m.run, new HandPilot(SHAKY, m.at * 31 + i, plan), end.time)
    fork.flights++
    if (alt.split.light - before > fork.yours) fork.held++
  }
}

/** What the autopilot would do next from the end of a tape, and every other line it could take. */
export function ahead(seed: number, log: readonly number[], seconds: number, tries: number): Fork {
  const run = new Run(seed)
  for (const s of log) run.step(s)
  return search({ depth: run.depth, at: run.log.length, run }, fly(run, new Pilot(), run.time + seconds), tries)
}
