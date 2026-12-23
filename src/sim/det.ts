/**
 * Arithmetic that gives the same bits in every browser.
 *
 * ECMAScript lets engines approximate Math.sin, Math.cos, Math.pow and Math.hypot as they like, and they do differ in
 * the last bit. A replay is only a list of inputs, so one bit of drift ends in a different score. The simulation uses
 * nothing but + - * / and Math.sqrt (exactly rounded by IEEE 754), plus the two series below.
 */
export const TAU = 6.283185307179586

export function dsin(x: number): number {
  x -= TAU * Math.floor(x / TAU + .5)
  // Fold to [-π/2, π/2], where the series is accurate to about 1e-10.
  if (x > TAU / 4) x = TAU / 2 - x
  else if (x < -TAU / 4) x = -TAU / 2 - x
  const y = x * x
  return x * (1 + y * (-1 / 6 + y * (1 / 120 + y * (-1 / 5040 + y * (1 / 362880 + y * (-1 / 39916800 + y / 6227020800))))))
}
export function dcos(x: number): number { return dsin(x + TAU / 4) }
export function len(x: number, y: number): number { return Math.sqrt(x * x + y * y) }

/** mulberry32: 32-bit integer state, so it is exact everywhere. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** An independent stream for one purpose, so a player's choices never shift what the next system contains. */
export function stream(seed: number, a: number, b = 0): () => number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35) ^ Math.imul(b + 1, 0x27d4eb2f)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  return rng(h ^ (h >>> 13))
}
