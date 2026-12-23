import { dcos, dsin, len } from './det.ts'
import { type Body, RS, body, moveBodies, pull } from './bodies.ts'
import { type Point, contains, crossing, roundness, signedArea } from './geometry.ts'
import { type Tuning, tune } from './perks.ts'
import { EDGE, FUSE, GIANT_R0, GIANT_R1, LIGHT_CYLINDER, type System, buildSystem } from './systems.ts'

export const TICK = 1 / 120
/** One input is held for two ticks, so input is sampled 60 times a second. */
export const HOLD = 2
/**
 * Inputs 0 to 17 are nine rudder positions times surge. 18 to 20 take an offered upgrade and 21 takes none. 22 does
 * nothing in flight: it marks where somebody took over a recorded run.
 */
export const PICK = 18, SKIP = 21, FORK = 22
export function symbol(turn: number, surge: boolean): number {
  return Math.max(-4, Math.min(4, Math.round(turn * 4))) + 4 + (surge ? 9 : 0)
}
/** Ticks between nudges of the wake. It moves a unit or so a second, so 15 times a second is smooth. */
const DRIFT_EVERY = 8
export const NEUTRAL = 4
export const START_CLOCK = 60, MAX_CLOCK = 90, MAX_CHAIN = 9

export interface WakePoint extends Point { t: number; v: number }
export interface Catch {
  depth: number; time: number; loop: Point[]; suns: { x: number; y: number; r: number; temp: number; mass: number; light: number; gift: number }[]
  round: number; area: number; light: number; chain: number; hole: boolean; seconds: number
}
export type RunEvent =
  | { type: 'catch'; catch: Catch }
  | { type: 'cut'; by: 'beam' | 'comet' | 'blast'; wake: WakePoint[] }
  | { type: 'hit' | 'swallowed'; x: number; y: number }
  | { type: 'lost'; body: Body }
  | { type: 'empty' | 'graze' | 'nova' | 'clear' | 'over' }

export type Phase = 'ready' | 'flying' | 'draft' | 'over'
export interface Splits { depth: number; kind: System['kind']; light: number; loops: number; suns: number; lost: number; seconds: number }

/** Adds the pull of every body at a point into out. */
export function field(bodies: readonly Body[], x: number, y: number, out: Point): Point {
  let ax = 0, ay = 0
  for (const b of bodies) {
    if (!b.gm) continue
    const dx = b.x - x, dy = b.y - y, r = len(dx, dy) || 1, a = pull(b, r) / r
    ax += dx * a; ay += dy * a
  }
  out.x = ax; out.y = ay
  return out
}

/**
 * One run, from the first system until the clock empties. It has no notion of wall time, screen size or randomness
 * outside the seed: the same seed and the same symbols always give the same run.
 */
export class Run {
  readonly seed: number
  /** Every symbol consumed so far. This is the whole replay. */
  readonly log: number[] = []
  depth = 0
  system!: System
  phase: Phase = 'ready'
  perks: number[] = []
  tuning: Tuning = tune([])
  offers: number[] = []
  ship = { x: 0, y: 0, vx: 0, vy: 0, px: 0, py: 0 }
  wake: WakePoint[] = []
  clock = START_CLOCK
  charge = 60
  light = 0
  chain = 0
  bestChain = 0
  /** Seconds flown in this system, and in total. */
  time = 0
  total = 0
  safe = 0
  /** Fastest coast, as a multiple of what the engine alone holds, and the system it happened in. */
  sling = { times: 1, depth: 0 }
  private coasting = 0
  grazing = 0
  surging = false
  turn = 0
  blast = -1
  catches: Catch[] = []
  splits: Splits[] = []
  /** Flown path of each system, sampled 30 times a second as x, y, speed. The plates are drawn from it. */
  paths: number[][] = []
  private tickCount = 0
  private acc: Point = { x: 0, y: 0 }

  constructor(seed: number) { this.seed = seed; this.enter() }

  /** An independent copy that will fly on exactly as this one would. Shares only finished records. */
  clone(): Run {
    const c = Object.create(Run.prototype) as Run
    Object.assign(c, this)
    const w = c as unknown as { log: number[]; acc: Point }
    w.log = [...this.log]; w.acc = { x: 0, y: 0 }
    c.system = { ...this.system, bodies: this.system.bodies.map(b => ({ ...b })) }
    c.ship = { ...this.ship }; c.wake = this.wake.map(p => ({ ...p })); c.tuning = { ...this.tuning }
    c.perks = [...this.perks]; c.offers = [...this.offers]; c.catches = [...this.catches]
    c.splits = this.splits.map(q => ({ ...q })); c.paths = [...this.paths]; c.paths[this.depth] = [...this.paths[this.depth]]
    return c
  }

  get prey(): Body[] { return this.system.bodies.filter(b => b.light > 0) }
  get speed(): number { return len(this.ship.vx, this.ship.vy) }
  get hole(): Body | undefined { return this.system.bodies.find(b => b.kind === 'hole') }
  /** Rate the ship's own clock runs at. Below 1 only near the hole. */
  get clockRate(): number {
    const h = this.hole
    return h ? Math.sqrt(1 - RS / Math.max(RS * 1.05, len(h.x - this.ship.x, h.y - this.ship.y))) : 1
  }
  get split(): Splits { return this.splits[this.splits.length - 1] }

  private enter(): void {
    this.system = buildSystem(this.seed, this.depth)
    this.phase = 'ready'; this.wake = []; this.time = 0; this.blast = -1; this.safe = 0; this.tickCount = 0
    this.splits.push({ depth: this.depth, kind: this.system.kind, light: 0, loops: 0, suns: 0, lost: 0, seconds: 0 })
    this.paths.push([])
    this.launch()
  }
  /** Puts the ship on the lower edge, drifting inward. */
  private launch(): void {
    const s = this.ship
    s.x = s.px = -150; s.y = s.py = 392
    const v = this.tuning.cruise
    s.vx = v * .8; s.vy = -v * .6
    // Never launch into a sun.
    for (let i = 0; i < 20 && this.system.bodies.some(b => len(b.x - s.x, b.y - s.y) < b.r + 60); i++) { s.x += 25; s.px = s.x }
  }

  /** Consumes one input. Neutral input before launch, and choices at the wrong moment, are ignored and not logged. */
  step(input: number): RunEvent[] {
    if (this.phase === 'over') return []
    if (input === FORK) { if (this.log.length) this.log.push(input); return [] }
    if (this.phase === 'draft') {
      const n = input - PICK
      if (input !== SKIP && !(n >= 0 && n < this.offers.length)) return []
      this.log.push(input)
      if (input !== SKIP) { this.perks.push(this.offers[n]); this.tuning = tune(this.perks) }
      this.offers = []; this.depth++; this.enter()
      return []
    }
    if (input < 0 || input >= PICK) return []
    if (this.phase === 'ready') {
      if (input === NEUTRAL) return []
      this.phase = 'flying'
    }
    this.log.push(input)
    this.turn = (input % 9 - 4) / 4
    const events: RunEvent[] = []
    for (const b of [this.ship, ...this.system.bodies]) { b.px = b.x; b.py = b.y }
    for (let i = 0; i < HOLD && this.phase === 'flying'; i++) this.tick(input >= 9, events)
    return events
  }

  private tick(surge: boolean, events: RunEvent[]): void {
    const h = TICK, t = this.tuning, s = this.ship, sys = this.system
    this.time += h; this.total += h; this.tickCount++
    this.split.seconds = this.time
    this.safe = Math.max(0, this.safe - h)
    moveBodies(sys.bodies, h)
    if (sys.spin) sys.beam += sys.spin * h
    this.ageGiant(events)
    this.lose(events)

    this.surging = surge && this.charge > 1
    this.charge = Math.max(0, Math.min(100, this.charge + (this.surging ? -t.surgeDrain : t.surgeFill) * h))

    // The rudder turns the velocity without changing its size, so it does no work. Only the engine, bleed and gravity
    // change speed. The rotation is exact because cos² + sin² = 1 to within the series error.
    const a = this.turn * t.turn * h, c = dcos(a), n = dsin(a)
    let vx = s.vx * c - s.vy * n, vy = s.vx * n + s.vy * c
    const v = len(vx, vy) || 1, goal = t.cruise * (this.surging ? t.surge : 1)
    const next = v + (goal - v) * (v < goal ? 3.4 : t.bleed) * h
    vx *= next / v; vy *= next / v
    this.push(vx, vy, h / 2)
    s.x += s.vx * h; s.y += s.vy * h
    this.push(s.vx, s.vy, h / 2)

    // Speed counts as a slingshot once surge has worn off and the ship is clear of whatever threw it.
    this.coasting = this.surging ? 0 : this.coasting + h
    if (this.coasting > 1.5 && len(this.acc.x, this.acc.y) < 60) { const times = this.speed / t.cruise; if (times > this.sling.times) this.sling = { times, depth: this.depth } }
    this.touch(events)
    this.driftWake(events)
    if (len(s.x - this.lastX, s.y - this.lastY) >= 4) this.lay(events)
    if (this.tickCount % 4 === 0) this.paths[this.depth].push(s.x, s.y, len(s.vx, s.vy))

    this.clock -= h * t.drain * this.clockRate
    if (this.clock <= 0) { this.clock = 0; this.phase = 'over'; events.push({ type: 'over' }) }
    else if (!sys.bodies.some(b => b.light > 0)) this.clear(events)
  }

  private get lastX(): number { return this.wake.length ? this.wake[this.wake.length - 1].x : 1e9 }
  private get lastY(): number { return this.wake.length ? this.wake[this.wake.length - 1].y : 1e9 }

  /** Gravity on the ship, plus the heliopause turning it back. */
  private push(vx: number, vy: number, dt: number): void {
    const s = this.ship, g = field(this.system.bodies, s.x, s.y, this.acc), k = this.tuning.gravity, d = len(s.x, s.y)
    s.vx = vx + g.x * k * dt; s.vy = vy + g.y * k * dt
    if (d > EDGE) { const back = (d - EDGE) * 14 * dt / d; s.vx -= s.x * back; s.vy -= s.y * back }
  }

  private ageGiant(events: RunEvent[]): void {
    const sys = this.system, giant = sys.bodies.find(b => b.kind === 'giant')
    if (giant) {
      const f = Math.min(1, this.time / FUSE)
      giant.r = GIANT_R0 + (GIANT_R1 - GIANT_R0) * f * f
      if (this.time >= sys.fuse) {
        const core = body(giant.id, 'dwarf', giant.x, giant.y, 1.4, 8, 30000, 134)
        sys.bodies[sys.bodies.indexOf(giant)] = core
        this.blast = giant.r * .5
        this.split.lost++
        events.push({ type: 'nova' })
      }
    }
    if (this.blast < 0) return
    const before = this.blast
    this.blast += 300 * TICK
    const s = this.ship, d = len(s.x, s.y) || 1
    if (d >= before && d < this.blast) { s.vx += s.x / d * 190; s.vy += s.y / d * 190 }
    if (this.blast > EDGE * 1.7) this.blast = -1
  }

  private touch(events: RunEvent[]): void {
    const s = this.ship
    let near = false
    for (const b of this.system.bodies) {
      const dx = s.x - b.x, dy = s.y - b.y, d = len(dx, dy) || 1, gap = d - b.r
      if (b.kind === 'comet') continue
      if (b.kind === 'hole') {
        if (d < RS * 1.25) {
          this.hurt(this.tuning.hitCost * 2); this.launch()
          events.push({ type: 'swallowed', x: b.x, y: b.y })
          return
        }
        if (d < RS * 5) near = true
        continue
      }
      if (gap < 4) {
        const nx = dx / d, ny = dy / d, into = (s.vx - b.vx) * nx + (s.vy - b.vy) * ny
        s.x = b.x + nx * (b.r + 4); s.y = b.y + ny * (b.r + 4)
        if (into < 0) { s.vx -= 1.8 * into * nx; s.vy -= 1.8 * into * ny }
        if (!this.safe) { this.hurt(this.tuning.hitCost); events.push({ type: 'hit', x: s.x, y: s.y }) }
      } else if (gap < 16 + b.r * .35) near = true
    }
    if (near && !this.safe) {
      if (!this.grazing) events.push({ type: 'graze' })
      this.grazing = .35
      this.charge = Math.min(100, this.charge + this.tuning.graze * TICK)
    } else this.grazing = Math.max(0, this.grazing - TICK)
  }
  private hurt(cost: number): void {
    this.clock = Math.max(0, this.clock - cost); this.chain = 0; this.wake = []; this.safe = 1.2
  }

  /** The wake is plasma with nothing holding it: it sinks toward mass, and the hole winds it round. */
  private driftWake(events: RunEvent[]): void {
    const w = this.wake, sys = this.system, life = this.tuning.wakeLife
    let old = 0
    while (old < w.length && this.time - w[old].t > life) old++
    if (old) w.splice(0, old)
    if (this.tickCount % DRIFT_EVERY === 0) {
      const k = this.tuning.wakeDrift * .035 * TICK * DRIFT_EVERY, g = this.acc, hole = this.hole
      for (const p of w) {
        field(sys.bodies, p.x, p.y, g)
        const a = len(g.x, g.y), cap = a > 900 ? 900 / a : 1
        p.x += g.x * k * cap; p.y += g.y * k * cap
        if (hole) {
          const dx = p.x - hole.x, dy = p.y - hole.y, r = Math.max(len(dx, dy), RS), swirl = 5200 * this.tuning.wakeDrift / (r * r) * TICK * DRIFT_EVERY
          p.x -= dy * swirl / 8; p.y += dx * swirl / 8
        }
      }
    }
    if (this.tuning.hardened) return
    let cut = -1, by: 'beam' | 'comet' | 'blast' = 'beam'
    if (sys.spin && sys.bodies.some(b => b.kind === 'pulsar')) {
      const c = dcos(sys.beam), n = dsin(sys.beam)
      for (let i = w.length - 1; i > cut; i--) if (Math.abs(w[i].x * n - w[i].y * c) < 5 && len(w[i].x, w[i].y) > LIGHT_CYLINDER) { cut = i; by = 'beam' }
    }
    if (this.blast > 0) for (let i = w.length - 1; i > cut; i--) if (Math.abs(len(w[i].x, w[i].y) - this.blast) < 6) { cut = i; by = 'blast' }
    for (const b of sys.bodies) {
      if (b.kind !== 'comet' || this.tickCount % 2) continue
      // Two ticks of travel, so a comet can't slip between samples.
      const from = { x: b.x - b.vx * TICK * 2, y: b.y - b.vy * TICK * 2 }
      for (let i = w.length - 2; i > cut; i--) if (crossing(from, b, w[i], w[i + 1])) { cut = i; by = 'comet' }
    }
    if (cut >= 0) events.push({ type: 'cut', by, wake: w.splice(0, cut + 1) })
  }

  private lay(events: RunEvent[]): void {
    const s = this.ship, w = this.wake, v = this.speed || 1
    const tip = { x: s.x, y: s.y, t: this.time, v }
    if (w.length > 14 && !this.safe) {
      const last = w[w.length - 1], nose = { x: s.x + s.vx / v * 6, y: s.y + s.vy / v * 6 }
      for (let i = 0; i < w.length - 12; i++) {
        // Neighbouring points are never more than about 10 apart, so anything further off can't cross.
        if (Math.abs(w[i].x - s.x) > 24 || Math.abs(w[i].y - s.y) > 24) continue
        const at = crossing(last, nose, w[i], w[i + 1])
        if (!at) continue
        const loop = [at, ...w.slice(i + 1).map(p => ({ x: p.x, y: p.y }))], area = Math.abs(signedArea(loop))
        if (area < 700) continue
        this.close(loop, area, events)
        // The tail before the crossing survives, so one line can close several loops.
        w.length = i + 1
        w.push({ ...at, t: w[i].t, v })
        break
      }
    }
    w.push(tip)
  }

  private close(loop: Point[], area: number, events: RunEvent[]): void {
    const t = this.tuning, caught = this.system.bodies.filter(b => b.light > 0 && contains(loop, b))
    if (!caught.length) { this.chain = 0; events.push({ type: 'empty' }); return }
    const hole = this.hole, holed = !!hole && contains(loop, hole)
    const round = roundness(loop), got = caught.reduce((sum, b) => sum + b.light, 0), many = caught.length
    this.chain = Math.min(MAX_CHAIN, this.chain + 1); this.bestChain = Math.max(this.bestChain, this.chain)
    const pay = lightFor({ got, many, area, round, chain: this.chain, holed, lap: Math.floor(this.depth / 6), tuning: t })
    const seconds = t.refund * many
    this.clock = Math.min(MAX_CLOCK, this.clock + seconds)
    this.charge = Math.min(100, this.charge + 12 * many)
    this.light += pay
    const sp = this.split
    sp.light += pay; sp.loops++; sp.suns += many
    const record: Catch = {
      depth: this.depth, time: this.time, loop, round, area, light: pay, chain: this.chain, hole: holed, seconds,
      suns: caught.map(b => ({ x: b.x, y: b.y, r: b.r, temp: b.temp, mass: b.mass, light: b.light, gift: b.gift })),
    }
    this.catches.push(record)
    for (const b of caught) if (b.gift >= 0 && !this.perks.includes(b.gift)) this.offers.push(b.gift)
    const taken = new Set(caught.map(b => b.id))
    // Take away the star something was orbiting and it leaves along its tangent.
    for (const b of this.system.bodies) if (b.pulledBy.some(id => taken.has(id))) b.pulledBy = []
    this.system.bodies = this.system.bodies.filter(b => !taken.has(b.id))
    events.push({ type: 'catch', catch: record })
  }

  /** Suns can leave for good: into the hole, or out past the edge. */
  private lose(events: RunEvent[]): void {
    const hole = this.hole
    for (const b of this.system.bodies) if (b !== hole && ((hole && len(b.x - hole.x, b.y - hole.y) < RS * 1.6) || len(b.x, b.y) > EDGE + 70)) {
      this.system.bodies = this.system.bodies.filter(o => o !== b)
      this.split.lost++
      events.push({ type: 'lost', body: b })
    }
  }

  private clear(events: RunEvent[]): void {
    this.phase = 'draft'
    this.clock = Math.min(MAX_CLOCK, this.clock + 6)
    events.push({ type: 'clear' })
  }
}

export interface Pay { got: number; many: number; area: number; round: number; chain: number; holed: boolean; lap: number; tuning: Tuning }
/** Light for a loop: (suns' light × how many + area ÷ 100) × roundness × chain. */
export function lightFor(p: Pay): number {
  const t = p.tuning
  let round = t.roundBonus
  for (let i = 0; i < t.roundPower; i++) round *= p.round
  const company = p.many > 1 ? t.groupPay : t.soloPay
  return Math.round((p.got * p.many + p.area / 100 * t.areaPay) * company * round * (1 + (p.chain - 1) * .25) * (p.holed ? 2 : 1) * (1 + p.lap))
}
