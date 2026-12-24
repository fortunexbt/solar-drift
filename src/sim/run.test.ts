import { describe, expect, it } from 'vitest'
import { len } from './det.ts'
import { PERKS, STOCK, tune } from './perks.ts'
import { autoplay } from './pilot.ts'
import { decode, encode, fingerprint, refly } from './replay.ts'
import { NEUTRAL, PICK, Run, SKIP, lightFor, symbol, type Pay } from './run.ts'
import { EDGE, FUSE, LIGHT_CYLINDER, buildSystem, kindAt } from './systems.ts'

const at = (kind: string, seed = 1) => {
  const run = new Run(seed)
  while (run.system.kind !== kind) { run.phase = 'draft'; run.step(SKIP) }
  return run
}

describe('systems', () => {
  it('start with the cluster, end each lap with the hole, and use all four others between', () => {
    for (let seed = 1; seed < 40; seed++) {
      const lap = [0, 1, 2, 3, 4, 5].map(d => kindAt(seed, d))
      expect(lap[0]).toBe('cluster'); expect(lap[5]).toBe('hole'); expect(new Set(lap).size).toBe(6)
    }
  })
  it('leave room to fly in 200 seeds of every kind', () => {
    for (let seed = 1; seed <= 200; seed++) for (let depth = 0; depth < 6; depth++) {
      const { bodies, kind } = buildSystem(seed, depth), prey = bodies.filter(b => b.light)
      expect(prey.length).toBeGreaterThanOrEqual(6)
      expect(bodies.filter(b => b.gift >= 0)).toHaveLength(3)
      for (const a of bodies) {
        expect(len(a.x, a.y) + a.r).toBeLessThan(EDGE)
        for (const b of bodies) if (a !== b && kind !== 'hole') expect(len(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r + 25)
      }
    }
  })
  it('deal twelve different upgrades over four systems', () => {
    const gifts = [0, 1, 2, 3].flatMap(d => buildSystem(9, d).bodies.map(b => b.gift).filter(g => g >= 0))
    expect(new Set(gifts).size).toBe(PERKS.length)
  })
})

describe('a run', () => {
  it('holds still and records nothing until the first input', () => {
    const run = new Run(3), x = run.ship.x
    for (let i = 0; i < 500; i++) run.step(NEUTRAL)
    expect(run.phase).toBe('ready'); expect(run.log).toHaveLength(0); expect(run.clock).toBe(60); expect(run.ship.x).toBe(x)
  })
  it('catches a sun with a held turn and keeps the older wake', () => {
    const run = new Run(3), sun = run.system.bodies[0]
    run.system.bodies = [{ ...sun, x: 0, y: 0, px: 0, py: 0, gm: 0, r: 12 }, { ...sun, id: 99, x: 300, y: 300 }]
    Object.assign(run.ship, { x: 52, y: 90, vx: 0, vy: -158 })
    let caught = 0
    for (let i = 0; i < 220 && !caught; i++) for (const e of run.step(symbol(i < 34 ? .02 : -1, false) === NEUTRAL && run.phase === 'ready' ? symbol(-.25, false) : symbol(i < 34 ? 0 : -1, false))) if (e.type === 'catch') caught = e.catch.suns.length
    expect(caught).toBe(1)
    expect(run.light).toBeGreaterThan(0)
    expect(run.wake.length).toBeGreaterThan(3)
  })
  it('offers only the upgrades on suns that were caught', () => {
    const run = autoplay(7919 * 7, 40)
    const taken = new Set(run.perks)
    expect(run.depth).toBeGreaterThan(0)
    expect(buildSystem(run.seed, 0).bodies.some(b => taken.has(b.gift))).toBe(true)
    const lost = at('giant'); lost.step(symbol(1, false))
    const giant = lost.system.bodies.find(b => b.kind === 'giant')!; giant.gift = 4
    lost.time = FUSE; lost.ship.x = -400; lost.step(symbol(0, false))
    expect(lost.system.bodies.some(b => b.kind === 'dwarf' && b.gift === -1)).toBe(true)
    expect(lost.split.lost).toBe(1)
  })
  it('burns wake outside the light cylinder and spares it inside', () => {
    const run = at('pulsar'); run.system.beam = 0; run.system.spin = .0001
    run.system.bodies = run.system.bodies.filter(b => b.kind === 'pulsar' || len(b.x, b.y) > 330)
    Object.assign(run.ship, { x: LIGHT_CYLINDER - 25, y: -30, vx: 0, vy: 158 })
    const cuts = () => { let n = 0; for (let i = 0; i < 30; i++) n += run.step(symbol(i ? 0 : .25, false)).filter(e => e.type === 'cut').length; return n }
    expect(cuts()).toBe(0)
    run.wake = []; Object.assign(run.ship, { x: LIGHT_CYLINDER + 60, y: -30, vx: 0, vy: 158 })
    expect(cuts()).toBeGreaterThan(0)
  })
  it('sends a comet off along its tangent when its star is caught', () => {
    const run = at('comets'), star = run.system.bodies[0], comet = run.system.bodies.find(b => b.kind === 'comet')!
    const s = 45, loop = [[-s, -s], [s, -s], [s, s], [-s, s]].map(([x, y]) => ({ x: star.x + x, y: star.y + y }))
    ;(run as unknown as { close(l: object, a: number, e: object[]): void }).close(loop, 8100, [])
    expect(run.system.bodies).not.toContain(star)
    const { vx, vy } = comet
    run.step(symbol(1, false))
    expect([comet.vx, comet.vy]).toEqual([vx, vy])
  })
})

describe('pay', () => {
  const base: Pay = { got: 100, many: 1, area: 0, round: 1, chain: 1, holed: false, lap: 0, tuning: tune([]) }
  it('rewards company, roundness, chains and nerve', () => {
    expect(lightFor(base)).toBe(100)
    expect(lightFor({ ...base, got: 200, many: 2 })).toBe(400)
    expect(lightFor({ ...base, round: .5 })).toBe(50)
    expect(lightFor({ ...base, chain: 5 })).toBe(200)
    expect(lightFor({ ...base, holed: true })).toBe(200)
  })
  it('gives every upgrade a gain and a price', () => {
    // Direction in which each number helps the player.
    const good: Record<string, number> = { cruise: 1, turn: 1, surge: 1, surgeDrain: -1, surgeFill: 1, graze: 1, wakeLife: 1, wakeDrift: -1, gravity: -1, bleed: -1, refund: 1, drain: -1, roundPower: -1, roundBonus: 1, soloPay: 1, groupPay: 1, areaPay: 1, hardened: 1 }
    for (const [i, p] of PERKS.entries()) {
      const t = tune([i]), signs = Object.entries(good).map(([k, s]) => Math.sign(Number(t[k as keyof typeof t]) - Number(STOCK[k as keyof typeof STOCK])) * s)
      expect(signs, p.name).toContain(1); expect(signs, p.name).toContain(-1)
    }
  })
  it('crosses over at 82% round for True circle', () => {
    const t = tune([6])
    expect(lightFor({ ...base, got: 1e4, round: .83, tuning: t })).toBeGreaterThan(8300)
    expect(lightFor({ ...base, got: 1e4, round: .81, tuning: t })).toBeLessThan(8100)
  })
})

describe('replays', () => {
  it('fly the same run to the last bit, through every system and draft', () => {
    for (const seed of [20261223, 7919 * 13, 4]) {
      const run = autoplay(seed), code = encode(run.seed, run.log), back = decode(code)!
      expect(back.log).toEqual(run.log)
      const again = refly(back.seed, back.log)
      expect(again.light).toBe(run.light); expect(fingerprint(again)).toBe(fingerprint(run))
      expect(code).toMatch(/^[\w-]+$/)
    }
  })
  it('notice a single changed input', () => {
    const run = autoplay(4), log = [...run.log], i = log.findIndex((s, k) => k > 100 && s < PICK)
    log[i] = log[i] === 0 ? 8 : 0
    expect(fingerprint(refly(4, log))).not.toBe(fingerprint(run))
  })
  it('reject damaged codes without throwing', () => {
    const good = encode(4, [0, 0, 0, 5, 18, 4])
    expect(decode(good)).not.toBeNull()
    for (const bad of ['', '!!!', 'AAAA', good.slice(0, 6), 'Ag' + 'A'.repeat(40), 'AgAAAAEA' + '_'.repeat(30)]) expect(() => decode(bad)).not.toThrow()
    expect(decode('AAAA')).toBeNull()
    for (let i = 0; i < 2000; i++) { const s = Array.from({ length: 24 }, () => 'ABCDwxyz019-_'[Math.floor(Math.random() * 13)]).join(''); const d = decode('Ag' + s); if (d) refly(d.seed, d.log, 2000) }
  })
})
