import type { Point } from '../sim/geometry.ts'
import type { Run } from '../sim/run.ts'
import { symbol } from '../sim/run.ts'

const LEFT = new Set(['ArrowLeft', 'a']), RIGHT = new Set(['ArrowRight', 'd']), SURGE = new Set([' ', 'Shift', 'ArrowUp', 'w'])

/** Turns keys, pads and drags into the one symbol per step that the simulation reads. */
export class Controls {
  private keys = new Set<string>()
  private pads = { left: false, right: false, surge: false }
  private aim: { x: number; y: number } | null = null
  private pointers = new Map<number, { x: number; y: number }>()
  /** Screen position to world position, set by whoever owns the camera. */
  toWorld: (x: number, y: number) => Point = (x, y) => ({ x, y })
  enabled = false

  constructor(surface: HTMLElement, pads: Record<'left' | 'right' | 'surge', HTMLElement>) {
    addEventListener('keydown', e => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (!this.enabled || e.metaKey || e.ctrlKey || e.altKey || !(LEFT.has(k) || RIGHT.has(k) || SURGE.has(k) || k === 'ArrowDown')) return
      e.preventDefault(); this.keys.add(k); this.aim = null
    })
    addEventListener('keyup', e => { this.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key) })
    surface.addEventListener('pointerdown', e => {
      if (!this.enabled) return
      surface.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.point()
    })
    surface.addEventListener('pointermove', e => { if (this.pointers.has(e.pointerId)) { this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.point() } })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, e => { this.pointers.delete(e.pointerId); this.point() })
    for (const name of ['left', 'right', 'surge'] as const) {
      const el = pads[name], set = (on: boolean) => { this.pads[name] = on; el.classList.toggle('on', on) }
      el.addEventListener('pointerdown', e => { if (this.enabled) { e.preventDefault(); el.setPointerCapture(e.pointerId); set(true) } })
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(type, () => set(false))
      el.addEventListener('contextmenu', e => e.preventDefault())
    }
  }
  /** The first finger or the mouse aims. A second finger surges. */
  private point(): void { this.aim = this.pointers.values().next().value ?? null }
  release(): void {
    this.keys.clear(); this.pointers.clear(); this.aim = null
    for (const k of ['left', 'right', 'surge'] as const) this.pads[k] = false
    document.querySelectorAll('#pads .on').forEach(el => el.classList.remove('on'))
  }

  read(run: Run): number {
    const any = (s: Set<string>) => { for (const k of s) if (this.keys.has(k)) return true; return false }
    let turn = Number(any(RIGHT) || this.pads.right) - Number(any(LEFT) || this.pads.left)
    if (!turn && this.aim) {
      const p = this.toWorld(this.aim.x, this.aim.y), s = run.ship, want = Math.atan2(p.y - s.y, p.x - s.x) - Math.atan2(s.vy, s.vx)
      // At the target there's nothing left to aim at, so hold the line.
      if (Math.hypot(p.x - s.x, p.y - s.y) > 14) turn = Math.max(-1, Math.min(1, Math.atan2(Math.sin(want), Math.cos(want)) * 2.6))
      // A tap straight ahead still has to launch.
      if (run.phase === 'ready' && Math.abs(turn) < .13) turn = .25
    }
    return symbol(turn, any(SURGE) || this.pads.surge || this.pointers.size > 1)
  }
}
