import { describe, expect, it } from 'vitest'
import { body, moveBodies, pull, RS, type Body } from './bodies.ts'
import { TAU, dcos, dsin } from './det.ts'
import { contains, crossing, roundness, signedArea, triangulate, type Point } from './geometry.ts'
import { Run, TICK, symbol } from './run.ts'
import { CLASSES, blackbody, css, planckXY } from './stars.ts'

const ring = (n: number, r: number, wobble = 0): Point[] => Array.from({ length: n }, (_, i) => {
  const a = i / n * TAU, q = r * (1 + wobble * Math.sin(a * 5))
  return { x: 900 + q * Math.cos(a), y: -400 + q * Math.sin(a) }
})

describe('portable arithmetic', () => {
  it('matches the platform sine and cosine to nine decimals', () => {
    for (let x = -40; x < 40; x += .037) {
      expect(Math.abs(dsin(x) - Math.sin(x))).toBeLessThan(1e-9)
      expect(Math.abs(dcos(x) - Math.cos(x))).toBeLessThan(1e-9)
    }
  })
})

describe('loops', () => {
  it('scores a circle as round and a sliver as not', () => {
    expect(roundness(ring(200, 60))).toBeGreaterThan(.999)
    expect(roundness([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }])).toBeCloseTo(Math.PI / 4)
    expect(roundness([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 1 }, { x: 0, y: 1 }])).toBeLessThan(.04)
  })
  it('fills a concave loop with triangles that add up to its area', () => {
    const loop = ring(90, 80, .4), t = triangulate(loop)
    let sum = 0
    for (let i = 0; i < t.length; i += 3) sum += Math.abs(signedArea([loop[t[i]], loop[t[i + 1]], loop[t[i + 2]]]))
    expect(sum).toBeCloseTo(Math.abs(signedArea(loop)), 6)
  })
  it('finds crossings and what is inside in either winding', () => {
    expect(crossing({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toEqual({ x: 1, y: 1 })
    expect(crossing({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBeNull()
    const loop = ring(50, 60)
    for (const w of [loop, [...loop].reverse()]) {
      expect(contains(w, { x: 900, y: -400 })).toBe(true)
      expect(contains(w, { x: 965, y: -400 })).toBe(false)
    }
  })
})

describe('stars', () => {
  it('follow the stated mass laws', () => {
    for (const c of CLASSES) {
      expect(Math.abs(c.radius - 17 * c.mass ** .45)).toBeLessThan(.4)
      expect(Math.abs(c.light - 100 * c.mass ** .875)).toBeLessThan(2)
    }
  })
  it('lands on published chromaticities for black bodies', () => {
    // CIE illuminant A is a 2856 K black body at (0.4476, 0.4074). 6500 K on the Planckian locus is (0.3135, 0.3237).
    for (const [k, x, y] of [[2856, .4476, .4074], [6500, .3135, .3237]]) {
      const got = planckXY(k)
      expect(Math.abs(got[0] - x)).toBeLessThan(.004)
      expect(Math.abs(got[1] - y)).toBeLessThan(.004)
    }
    expect(blackbody(3000)[2]).toBeLessThan(blackbody(3000)[0])
    expect(blackbody(20000)[0]).toBeLessThan(blackbody(20000)[2])
    expect(css(6600)).toMatch(/^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/)
  })
})

describe('gravity', () => {
  const energy = (a: Body, b: Body) => .5 * a.mass * (a.vx ** 2 + a.vy ** 2) + .5 * b.mass * (b.vx ** 2 + b.vy ** 2) - a.gm * b.mass / Math.hypot(a.x - b.x, a.y - b.y)
  it('keeps the energy and momentum of a binary for ten minutes', () => {
    const run = new Run(1); while (run.system.kind !== 'binary') { run.phase = 'draft'; run.step(21) }
    const [a, b] = run.system.bodies, pair = [a, b], before = energy(a, b)
    for (let i = 0; i < 600 / TICK; i++) moveBodies(pair, TICK)
    expect(Math.abs(energy(a, b) / before - 1)).toBeLessThan(1e-4)
    expect(Math.hypot(a.vx * a.mass + b.vx * b.mass, a.vy * a.mass + b.vy * b.mass)).toBeLessThan(1e-6)
  })
  it('gives comets Kepler\u2019s second and third laws', () => {
    const star = body(0, 'star', 0, 0, 3.4, 29, 12500, 1), c = body(1, 'comet', 300, 0, 0, 7, 9000, 90)
    c.vy = .6 * Math.sqrt(star.gm / 300); c.pulledBy = [0]
    const swept = () => c.x * c.vy - c.y * c.vx, start = swept()
    const a = 1 / (2 / 300 - c.vy ** 2 / star.gm), period = TAU * Math.sqrt(a ** 3 / star.gm)
    let t = 0, last = c.y, back = 0
    while (!back && t < 200) { moveBodies([star, c], TICK); t += TICK; if (last < 0 && c.y >= 0) back = t; last = c.y }
    expect(Math.abs(swept() / start - 1)).toBeLessThan(1e-9)
    expect(back).toBeCloseTo(period, 1)
  })
  it('has no stable orbit inside three Schwarzschild radii', () => {
    const nudge = (at: number) => {
      const hole = body(0, 'hole', 0, 0, 20, 16, 0, 0), s = body(1, 'star', at * RS, 0, 0, 1, 1, 1)
      s.vy = Math.sqrt(pull(hole, at * RS) * at * RS); s.vx = -8; s.pulledBy = [0]
      let least = Infinity
      for (let i = 0; i < 30 / TICK; i++) { moveBodies([hole, s], TICK); least = Math.min(least, Math.hypot(s.x, s.y) / RS) }
      return least
    }
    expect(nudge(3.6)).toBeGreaterThan(3)
    expect(nudge(2.7)).toBeLessThan(1.3)
  })
})

describe('flying past a mass', () => {
  /** Coasts the ship past one star with engine and bleed off, and returns speed after over speed before. */
  const flyby = (starVy: number, turn = 0, steps = 230) => {
    const run = new Run(5), star = body(0, 'star', 0, 0, 5.5, 20, 9000, 100)
    star.vy = starVy
    run.system.bodies = [star]; run.wake = []
    Object.assign(run.tuning, { cruise: 0, bleed: 0 })
    Object.assign(run.ship, { x: -420, y: -50, vx: 200, vy: 0 })
    star.y = -starVy * 2.1
    const at = (r: number) => run.speed ** 2 / 2 - star.gm / r, before = at(Math.hypot(run.ship.x, run.ship.y - star.y))
    for (let i = 0; i < steps; i++) run.step(symbol(turn || (i ? 0 : .25), false))
    return Math.sqrt(2 * at(Math.hypot(run.ship.x - star.x, run.ship.y - star.y))) / Math.sqrt(2 * before)
  }
  it('returns the speed a fixed star lent, whatever the rudder does', () => {
    expect(flyby(0)).toBeCloseTo(1, 3)
    expect(flyby(0, .25, 120)).toBeCloseTo(1, 3)
  })
  it('gains speed behind a moving star and loses it in front', () => {
    expect(flyby(70)).toBeGreaterThan(1.1)
    expect(flyby(-70)).toBeLessThan(.92)
  })
  it('slows the ship\u2019s clock near the hole', () => {
    const run = new Run(1); while (run.system.kind !== 'hole') { run.phase = 'draft'; run.step(21) }
    Object.assign(run.ship, { x: RS * 2, y: 0 })
    expect(run.clockRate).toBeCloseTo(Math.SQRT1_2)
    Object.assign(run.ship, { x: 400, y: 0 })
    expect(run.clockRate).toBeGreaterThan(.97)
  })
})
