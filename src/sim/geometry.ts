export interface Point { x: number; y: number }

/** Signed shoelace area. Taken about the first vertex so it stays accurate far from the origin. */
export function signedArea(poly: readonly Point[]): number {
  if (poly.length < 3) return 0
  const o = poly[0]
  let sum = 0
  for (let i = 1; i < poly.length - 1; i++) {
    sum += (poly[i].x - o.x) * (poly[i + 1].y - o.y) - (poly[i + 1].x - o.x) * (poly[i].y - o.y)
  }
  return sum / 2
}
export function perimeter(poly: readonly Point[]): number {
  let sum = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], dx = b.x - a.x, dy = b.y - a.y
    sum += Math.sqrt(dx * dx + dy * dy)
  }
  return sum
}
/** Isoperimetric quotient 4πA/P². A circle is 1, a square 0.785, a sliver 0. */
export function roundness(poly: readonly Point[]): number {
  const p = perimeter(poly)
  return p === 0 ? 0 : Math.min(1, 4 * 3.141592653589793 * Math.abs(signedArea(poly)) / (p * p))
}
export function contains(poly: readonly Point[], p: Point): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
/** Where segment ab crosses cd, or null when they miss or run parallel. */
export function crossing(a: Point, b: Point, c: Point, d: Point): Point | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y
  const den = rx * sy - ry * sx
  if (den === 0) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + rx * t, y: a.y + ry * t } : null
}
export function centroid(poly: readonly Point[]): Point {
  let x = 0, y = 0
  for (const p of poly) { x += p.x; y += p.y }
  return { x: x / poly.length, y: y / poly.length }
}
/** Ear clipping, for filling a closed loop of any shape. Returns vertex indices, three per triangle. */
export function triangulate(poly: readonly Point[]): number[] {
  const ring = poly.map((_, i) => i), out: number[] = [], ccw = signedArea(poly) > 0 ? 1 : -1
  const cross = (a: Point, b: Point, c: Point) => ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * ccw
  while (ring.length > 3) {
    let cut = -1
    for (let i = 0; i < ring.length && cut < 0; i++) {
      const ia = ring[(i + ring.length - 1) % ring.length], ib = ring[i], ic = ring[(i + 1) % ring.length]
      const a = poly[ia], b = poly[ib], c = poly[ic]
      if (cross(a, b, c) <= 0) continue
      if (ring.every(k => k === ia || k === ib || k === ic || cross(a, b, poly[k]) < 0 || cross(b, c, poly[k]) < 0 || cross(c, a, poly[k]) < 0)) cut = i
    }
    if (cut < 0) return out
    out.push(ring[(cut + ring.length - 1) % ring.length], ring[cut], ring[(cut + 1) % ring.length])
    ring.splice(cut, 1)
  }
  if (ring.length === 3) out.push(...ring)
  return out
}
