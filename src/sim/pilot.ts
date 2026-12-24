import { type Body, moveBodies } from './bodies.ts'
import type { Point } from './geometry.ts'
import { NEUTRAL, PICK, Run, SKIP, field, lightFor, symbol } from './run.ts'
import { EDGE, LIGHT_CYLINDER } from './systems.ts'

export interface Plan { ids: number[]; r: number; way: 1 | -1; until: number; x: number; y: number; value: number }
const angle = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/**
 * The autopilot. It lists every circle that would enclose up to four suns without touching a star, estimates the light
 * each one pays per second, takes the best and steers round it, correcting for gravity as it goes. It reads the same
 * state a player sees and answers with the same inputs, so its runs are ordinary replays.
 */
export class Pilot {
  private plan: Plan | null
  private known = -1

  /** Given a plan, flies that one first and then goes back to choosing for itself. */
  constructor(first: Plan | null = null) { this.plan = first }

  /** Commits to a plan now. */
  take(plan: Plan, run: Run): void { this.plan = plan; this.known = run.system.bodies.length }

  input(run: Run): number {
    if (run.phase === 'draft') return run.offers.length ? PICK : SKIP
    if (run.phase === 'over') return NEUTRAL
    const alive = run.system.bodies.length
    if (this.plan && this.known < 0) this.known = alive
    if (!this.plan || alive !== this.known || run.time > this.plan.until || !this.plan.ids.every(id => run.system.bodies.some(b => b.id === id))) {
      this.known = alive; this.plan = this.plans(run)[0] ?? null
    }
    return this.steer(run)
  }

  /** The middle of a set of bodies: halfway between the two extremes along the longest span. */
  private circle(set: readonly Body[]): Point {
    let far = -1, c: Point = { x: set[0].x, y: set[0].y }
    for (const a of set) for (const b of set) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), span = d + a.r + b.r
      if (span > far) { far = span; const k = d ? (d / 2 + (b.r - a.r) / 2) / d : 0; c = { x: a.x + dx * k, y: a.y + dy * k } }
    }
    return c
  }

  /** Every loop worth trying from here, best estimate first. */
  plans(run: Run): Plan[] {
    const s = run.ship, speed = Math.max(run.speed, run.tuning.cruise), least = run.tuning.cruise / run.tuning.turn * 1.12
    // Where everything will be in a second and a half, roughly when a loop is half done.
    const later = run.system.bodies.map(b => ({ ...b }))
    if (later.some(b => b.vx || b.vy)) for (let i = 0; i < 45; i++) moveBodies(later, 1 / 30)
    const prey = later.filter(b => b.light > 0), rest = later
    const found: Plan[] = []
    const consider = (set: Body[]) => {
      const c = this.circle(set)
      const r = Math.max(least, ...set.map(b => Math.hypot(b.x - c.x, b.y - c.y) + b.r + 20))
      const lap = 2 * Math.PI * r / speed
      if (lap > run.tuning.wakeLife * .88 || Math.hypot(c.x, c.y) + r > EDGE + 10) return
      let bad = 0
      for (const b of rest) {
        if (set.includes(b) || b.kind === 'comet') continue
        const gap = Math.abs(Math.hypot(b.x - c.x, b.y - c.y) - r) - b.r
        if (gap < 12) bad += b.kind === 'hole' ? 3 : 1
        if (b.kind === 'hole' && r < 75 && Math.hypot(b.x - c.x, b.y - c.y) < 130) bad += 2
      }
      if (bad > 1) return
      const inside = prey.filter(b => Math.hypot(b.x - c.x, b.y - c.y) < r)
      const d = Math.hypot(c.x - s.x, c.y - s.y), away = Math.abs(d - r) / speed
      const pay = lightFor({ got: inside.reduce((n, b) => n + b.light, 0), many: inside.length, area: Math.PI * r * r, round: .93, chain: 1, holed: false, lap: 0, tuning: run.tuning })
      const heading = Math.atan2(s.vy, s.vx), to = Math.atan2(c.y - s.y, c.x - s.x)
      const back = d > r ? Math.abs(angle(to - heading)) / run.tuning.turn : 0
      const value = (pay + 130 * inside.length) / (away + lap + back + .4) * (bad ? .35 : 1) * this.patience(run, set, c, r, away + back, lap)
      const side = (c.x - s.x) * s.vy - (c.y - s.y) * s.vx, until = run.time + away + back + lap * 1.6 + 1
      if (value > 0) found.push({ ids: set.map(b => b.id), r, way: side > 0 ? 1 : -1, until, x: c.x, y: c.y, value })
    }
    for (let i = 0; i < prey.length; i++) {
      consider([prey[i]])
      for (let j = i + 1; j < prey.length; j++) {
        consider([prey[i], prey[j]])
        for (let k = j + 1; k < prey.length; k++) {
          consider([prey[i], prey[j], prey[k]])
          for (let l = k + 1; l < prey.length; l++) consider([prey[i], prey[j], prey[k], prey[l]])
        }
      }
    }
    return found.sort((a, b) => b.value - a.value)
  }

  /** Marks down loops a beam would cut, and suns that something still orbits. */
  private patience(run: Run, set: Body[], c: Point, r: number, wait: number, lap: number): number {
    const { beam, spin, bodies } = run.system
    if (bodies.some(b => !set.some(s => s.id === b.id) && b.light > 0 && b.pulledBy.some(id => set.some(s => s.id === id)))) return .3
    if (!spin || !bodies.some(b => b.kind === 'pulsar')) return 1
    const d = Math.hypot(c.x, c.y)
    if (d < r) return d + r < LIGHT_CYLINDER ? 1 : 0
    const turnTo = (Math.atan2(c.y, c.x) - beam) * Math.sign(spin), half = Math.PI
    const hits = (((turnTo % half) + half) % half) / Math.abs(spin), spread = Math.asin(Math.min(1, r / d)) / Math.abs(spin)
    const every = half / Math.abs(spin)
    for (let at = hits - every; at < wait + lap + every; at += every) if (at + spread > wait && at - spread < wait + lap) return .3
    return 1
  }

  private steer(run: Run): number {
    const s = run.ship, v = run.speed || 1, plan = this.plan, heading = Math.atan2(s.vy, s.vx), t = run.tuning
    let want: number
    if (plan) {
      const set = run.system.bodies.filter(b => plan.ids.includes(b.id))
      const c = set.some(b => b.vx || b.vy) ? this.circle(set) : plan
      const dx = s.x - c.x, dy = s.y - c.y, d = Math.hypot(dx, dy) || 1
      const off = d - plan.r, lean = Math.max(-1.3, Math.min(1.5, off * .024))
      // Tangent to the circle, leaned inward when outside it and outward when inside.
      want = Math.atan2(dy, dx) + plan.way * (Math.PI / 2 + lean)
      if (off > plan.r * .9) {
        const reach = Math.asin(Math.min(1, plan.r / d))
        want = Math.atan2(-dy, -dx) - plan.way * reach
      }
    } else want = Math.atan2(-s.y, -s.x)
    // Steer off anything solid dead ahead.
    for (const b of run.system.bodies) {
      if (b.kind === 'comet') continue
      const dx = b.x - s.x, dy = b.y - s.y, d = Math.hypot(dx, dy), clear = b.kind === 'hole' ? 62 : b.r + 14
      const along = (dx * s.vx + dy * s.vy) / v, across = (dx * s.vy - dy * s.vx) / v
      if (along > 0 && along < 110 && d < 110 + b.r && Math.abs(across) < clear) {
        const dodge = heading + (across > 0 ? 1 : -1) * 1.1 * (1 - Math.abs(across) / clear + .3)
        want = Math.abs(angle(want - heading)) > .9 && (angle(want - heading) > 0) === (across > 0) ? want : dodge
      }
    }
    const g = field(run.system.bodies, s.x, s.y, { x: 0, y: 0 }), bend = (s.vx * g.y - s.vy * g.x) * t.gravity / (v * v)
    const rate = plan && Math.abs(angle(want - heading)) < .5 ? plan.way * v / plan.r : 0
    const error = angle(want - heading), straight = !!plan && Math.abs(error) < .2 && Math.hypot(s.x - plan.x, s.y - plan.y) > plan.r * 2.4
    const input = symbol((error * 7 + rate - bend) / t.turn, straight && run.charge > 25)
    return input === NEUTRAL && run.phase === 'ready' ? symbol(.25, false) : input
  }
}

/** Flies the autopilot over a whole seed. The result is a normal run whose log can be replayed or raced. */
export function autoplay(seed: number, limitSeconds = 600): Run {
  const run = new Run(seed), pilot = new Pilot()
  while (run.phase !== 'over' && run.total < limitSeconds) run.step(pilot.input(run))
  return run
}
