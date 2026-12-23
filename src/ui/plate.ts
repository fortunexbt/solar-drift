import { blackbody } from '../sim/stars.ts'
import type { Fork } from '../sim/analyst.ts'
import type { Run } from '../sim/run.ts'
import { EDGE, SYSTEMS } from '../sim/systems.ts'

const TABLE = Array.from({ length: 48 }, (_, i) => blackbody(1800 * (16000 / 1800) ** (i / 47)).map(v => Math.round(255 * v ** (1 / 2.2))).join(','))
const heat = (f: number) => TABLE[Math.max(0, Math.min(47, Math.round(f * 47)))]

/**
 * The exposure plate: one system, drawn as if a camera had been left open for the whole flight. The path is there in
 * full, hotter where the ship was faster, and the loops that caught something are burned in. Given a fork, the flight
 * dims and the lines that could have been flown from that moment are drawn over it.
 */
export function drawPlate(g: CanvasRenderingContext2D, run: Run, d: number, x: number, y: number, r: number, scale: number, fork: Fork | null = null): void {
  const k = r / (EDGE + 26), path = run.paths[d], split = run.splits[d], dim = fork ? .3 : 1
  g.save()
  g.translate(x, y)
  g.beginPath(); g.arc(0, 0, r, 0, 7); g.clip()
  const base = g.createRadialGradient(0, 0, 0, 0, 0, r)
  base.addColorStop(0, '#15161b'); base.addColorStop(.75, '#0e0f14'); base.addColorStop(1, '#08090c')
  g.fillStyle = base; g.fillRect(-r, -r, 2 * r, 2 * r)
  g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; g.lineJoin = 'round'
  const mine = run.catches.filter(c => c.depth === d), warmth = (t: number) => heat(Math.log(t / 1800) / Math.log(16000 / 1800))
  const trace = (p: readonly { x: number; y: number }[]) => { g.beginPath(); p.forEach((q, i) => i ? g.lineTo(q.x * k, q.y * k) : g.moveTo(q.x * k, q.y * k)) }
  for (const c of mine) {
    const col = warmth(c.suns.reduce((n, s) => n + s.temp, 0) / c.suns.length)
    trace(c.loop); g.closePath()
    g.fillStyle = `rgba(${col},${.13 * dim})`; g.fill()
    g.strokeStyle = `rgba(${col},${.5 * dim})`; g.lineWidth = Math.max(1.2 * scale, 5 * k); g.stroke()
  }
  for (const [wide, alpha] of [[9, .07], [2.4, .55]]) for (let i = 3; i < path.length; i += 3) {
    const f = Math.max(0, Math.min(1, (path[i + 2] - 90) / 230))
    g.strokeStyle = `rgba(${heat(.12 + .88 * f)},${alpha * (1.1 - .45 * f) * dim})`; g.lineWidth = Math.max(wide > 5 ? 3 * scale : .8 * scale, wide * k)
    g.beginPath(); g.moveTo(path[i - 3] * k, path[i - 2] * k); g.lineTo(path[i] * k, path[i + 1] * k); g.stroke()
  }
  const dot = (px: number, py: number, pr: number, temp: number, level: number) => {
    const col = warmth(temp), R = Math.max(pr * k * 3.4, 5 * scale), s = g.createRadialGradient(px * k, py * k, 0, px * k, py * k, R)
    s.addColorStop(0, `rgba(255,255,255,${level})`); s.addColorStop(.2, `rgba(${col},${level})`); s.addColorStop(.34, `rgba(${col},${.3 * level})`); s.addColorStop(1, `rgba(${col},0)`)
    g.fillStyle = s; g.fillRect(px * k - R, py * k - R, 2 * R, 2 * R)
  }
  for (const c of mine) for (const s of c.suns) dot(s.x, s.y, s.r, s.temp, 1)
  // Suns still burning when the clock ran out are faint.
  if (d === run.depth) for (const b of run.system.bodies) if (b.light) dot(b.x, b.y, b.r, b.temp, .35)
  g.globalCompositeOperation = 'source-over'
  if (split.kind === 'hole') { g.fillStyle = '#000'; g.beginPath(); g.arc(0, 0, 42 * k, 0, 7); g.fill() }
  if (fork) {
    const pairs = (p: readonly number[]) => Array.from({ length: p.length >> 1 }, (_, i) => ({ x: p[i * 2], y: p[i * 2 + 1] }))
    const line = (p: readonly number[], style: string, w: number, dash: number[] = []) => { trace(pairs(p)); g.setLineDash(dash.map(v => v * scale)); g.strokeStyle = style; g.lineWidth = w * scale; g.stroke(); g.setLineDash([]) }
    for (const o of fork.options) if (!o.best) line(o.path, '#c0d1ff40', 1)
    line(fork.mine, '#ffae59', 2.2, [6, 5])
    const best = fork.options.find(o => o.best)
    if (best) { line(best.path, '#c0d1ff55', 8); line(best.path, '#ffffff', 2.6) }
    const at = fork.mine
    if (at.length > 1) { g.fillStyle = '#fff2eb'; g.beginPath(); g.arc(at[0] * k, at[1] * k, 4.5 * scale, 0, 7); g.fill() }
  }
  g.restore()
  g.strokeStyle = '#3b3f4b'; g.lineWidth = scale; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke()
}

/** Every plate of a run on one sheet, for saving as a picture. */
export function drawSheet(run: Run, title: string): HTMLCanvasElement {
  const n = run.splits.length, cols = n < 3 ? n : n < 5 ? 2 : Math.ceil(n / Math.ceil(n / 4)), rows = Math.ceil(n / cols), R = 320, pad = 70, cap = 110
  const c = document.createElement('canvas'), g = c.getContext('2d')!
  c.width = Math.max(1000, cols * 2 * R + (cols + 1) * pad); c.height = 230 + rows * (2 * R + cap)
  g.fillStyle = '#050609'; g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#fff2eb'; g.font = "84px 'Drift Title'"; g.fillText(run.light.toLocaleString('en'), pad, 130)
  g.fillStyle = '#a9b0c0'; g.font = "400 30px 'Drift Text'"; g.fillText(title, pad, 182)
  run.splits.forEach((s, d) => {
    const row = Math.floor(d / cols), x = pad + R + (d % cols) * (2 * R + pad), y = 230 + R + row * (2 * R + cap)
    drawPlate(g, run, d, x, y, R, 2)
    g.textAlign = 'center'; g.fillStyle = '#fff2eb'; g.font = "600 27px 'Drift Text'"; g.fillText(`${SYSTEMS[s.kind].name}, ${s.light.toLocaleString('en')} light`, x, y + R + 44); g.textAlign = 'left'
  })
  return c
}
