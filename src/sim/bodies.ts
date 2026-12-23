import { len } from './det.ts'
import { G } from './stars.ts'

export type Kind = 'star' | 'giant' | 'dwarf' | 'pulsar' | 'comet' | 'hole'
export interface Body {
  id: number; kind: Kind
  x: number; y: number; vx: number; vy: number
  /** Position one tick ago, for drawing between ticks. */
  px: number; py: number
  mass: number; gm: number; r: number; temp: number; light: number
  /** Ids of the bodies whose pull moves this one. Empty means it stays put. */
  pulledBy: number[]
  /** Fraction of speed lost per second, for stars sinking into the hole. */
  drag: number
  /** Upgrade this star carries, or -1. */
  gift: number
}

/** Schwarzschild radius of the hole in play units. */
export const RS = 16

export function body(id: number, kind: Kind, x: number, y: number, mass: number, r: number, temp: number, light: number): Body {
  return { id, kind, x, y, vx: 0, vy: 0, px: x, py: y, mass, gm: mass * G, r, temp, light, pulledBy: [], drag: 0, gift: -1 }
}

/**
 * Pull of one body at a distance. Everything is Newtonian except the hole, which uses the Paczyński-Wiita potential
 * -GM/(r - rs). That one change reproduces the innermost stable orbit at 3 rs that general relativity predicts.
 */
export function pull(b: Body, r: number): number {
  if (b.kind === 'hole') { const d = Math.max(r - RS, 2); return b.gm / (d * d) }
  const d = Math.max(r, b.r * .8)
  return b.gm / (d * d)
}

/** Moves the bodies that orbit something. Kick, drift, kick: a symplectic step, so orbits don't spiral on their own. */
export function moveBodies(bodies: Body[], h: number): void {
  const kick = (dt: number) => {
    for (const b of bodies) {
      if (!b.pulledBy.length) continue
      for (const s of bodies) {
        if (!b.pulledBy.includes(s.id)) continue
        const dx = s.x - b.x, dy = s.y - b.y, r = len(dx, dy) || 1, a = pull(s, r) * dt / r
        b.vx += dx * a; b.vy += dy * a
      }
      if (b.drag) { b.vx -= b.vx * b.drag * dt; b.vy -= b.vy * b.drag * dt }
    }
  }
  for (const b of bodies) { b.px = b.x; b.py = b.y }
  kick(h / 2)
  for (const b of bodies) { b.x += b.vx * h; b.y += b.vy * h }
  kick(h / 2)
}
