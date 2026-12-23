import { FORK, Run } from './run.ts'

/**
 * A replay is a seed and a list of symbols. Each byte holds a symbol in its top five bits and a repeat count of 1 to 7
 * in the rest. A count of 0 means a longer run follows as a base-128 varint. A two-minute run fits in about 1 KB.
 */
const VERSION = 2
/** Longest replay that will be flown: 30 minutes at 60 inputs a second. */
const MAX_SYMBOLS = 108_000

export function encode(seed: number, log: readonly number[]): string {
  const bytes = [VERSION, seed >>> 24, seed >>> 16 & 255, seed >>> 8 & 255, seed & 255]
  for (let i = 0; i < log.length;) {
    let n = 1
    while (log[i + n] === log[i]) n++
    if (n < 8) bytes.push(log[i] << 3 | n)
    else {
      bytes.push(log[i] << 3)
      let rest = n
      while (rest > 127) { bytes.push(rest & 127 | 128); rest >>>= 7 }
      bytes.push(rest)
    }
    i += n
  }
  let text = ''
  for (const b of bytes) text += String.fromCharCode(b)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decode(code: string): { seed: number; log: number[] } | null {
  let text: string
  try { text = atob(code.replace(/-/g, '+').replace(/_/g, '/')) } catch { return null }
  const b = Array.from(text, c => c.charCodeAt(0))
  if (b.length < 6 || b[0] !== VERSION) return null
  const seed = (b[1] << 24 | b[2] << 16 | b[3] << 8 | b[4]) >>> 0, log: number[] = []
  for (let i = 5; i < b.length; i++) {
    const symbol = b[i] >> 3
    let n = b[i] & 7
    if (!n) for (let shift = 0; ; shift += 7) {
      if (++i >= b.length || shift > 21) return null
      n |= (b[i] & 127) << shift
      if (b[i] < 128) break
    }
    if (symbol > FORK || log.length + n > MAX_SYMBOLS) return null
    for (let k = 0; k < n; k++) log.push(symbol)
  }
  return seed && log.length ? { seed, log } : null
}

/** Flies a replay from the start, stopping after a number of symbols if asked. */
export function refly(seed: number, log: readonly number[], until = log.length): Run {
  const run = new Run(seed)
  for (let i = 0; i < until && i < log.length; i++) run.step(log[i])
  return run
}

/** Short fingerprint of the full floating-point state. Two engines agree only if every bit does. */
export function fingerprint(run: Run): string {
  const s = run.ship
  const all = [s.x, s.y, s.vx, s.vy, run.clock, run.charge, run.light, ...run.wake.flatMap(p => [p.x, p.y]), ...run.system.bodies.flatMap(b => [b.x, b.y, b.vx, b.vy])]
  let h = 0x811c9dc5
  for (const byte of new Uint8Array(new Float64Array(all).buffer)) h = Math.imul(h ^ byte, 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}
