import type { Point } from '../sim/geometry.ts'
import { Pilot } from '../sim/pilot.ts'
import { decode } from '../sim/replay.ts'
import { Run } from '../sim/run.ts'

/** Path samples per second in Run.paths. */
const RATE = 30

/** Another run of the same sky, flown out in full a few milliseconds at a time while you read the board. */
export class Ghost {
  readonly name: string
  readonly run: Run
  done = false
  private readonly log: number[] | null
  private readonly pilot = new Pilot()
  private at = 0

  constructor(seed: number, name: string, code: string | null) {
    const back = code ? decode(code) : null
    this.name = name; this.run = new Run(seed); this.log = back && back.seed === seed ? back.log : null
  }
  /** Flies on for about this many milliseconds. */
  work(budget: number): void {
    const until = performance.now() + budget, { run, log } = this
    while (!this.done && performance.now() < until) for (let i = 0; i < 20 && !this.done; i++) {
      run.step(log ? log[this.at++] : this.pilot.input(run))
      this.done = run.phase === 'over' || run.total > 900 || (!!log && this.at >= log.length)
    }
  }
  /** The last second and a half of its line at a moment in a system, empty if it never got there. */
  trail(depth: number, time: number): Point[] {
    const p = this.run.paths[depth], out: Point[] = []
    if (!p) return out
    const f = time * RATE, end = Math.min(p.length / 3 - 1, Math.floor(f))
    if (f > p.length / 3 + RATE) return out
    for (let i = Math.max(0, end - 45); i <= end; i++) out.push({ x: p[i * 3], y: p[i * 3 + 1] })
    return out
  }
  /** Light it had collected by the same moment, or null when it had already stopped. */
  light(depth: number, time: number): number | null {
    if (!this.done && depth >= this.run.depth) return null
    if (depth > this.run.depth) return null
    let sum = 0
    for (const c of this.run.catches) if (c.depth < depth || (c.depth === depth && c.time <= time)) sum += c.light
    return sum
  }
}
