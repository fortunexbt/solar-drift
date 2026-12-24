import type { Run } from '../sim/run.ts'
import { encode } from '../sim/replay.ts'

export interface Kept { light: number; code: string }
interface Saved { best: (Kept & { seed: number }) | null; skies: Record<string, Kept>; order: number[]; flights: number }
const KEY = 'solarDrift2', SOUND = 'solarDriftOrbitSound', KEEP = 40

/** Best runs on this device. Everything still works when storage is blocked, it just isn't remembered. */
export class Store {
  private data: Saved = { best: null, skies: {}, order: [], flights: 0 }
  sound = false
  /** Best score from the first version of the game, which paid by different rules. */
  firstVersionBest = 0
  constructor() {
    try {
      this.sound = localStorage.getItem(SOUND) === 'on'
      this.firstVersionBest = Number(localStorage.getItem('solarDriftOrbitBest')) || 0
      const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null
      if (d && typeof d.skies === 'object' && Array.isArray(d.order)) this.data = { best: d.best ?? null, skies: d.skies ?? {}, order: d.order, flights: d.flights ?? 0 }
    } catch { /* Storage is optional. */ }
  }
  get best(): Saved['best'] { return this.data.best }
  get flights(): number { return this.data.flights }
  sky(seed: number): Kept | null { return this.data.skies[seed] ?? null }

  /** Records a finished run. Says whether it beat this sky, and everything. */
  finish(run: Run): { sky: boolean; ever: boolean; before: number } {
    const d = this.data, old = d.skies[run.seed], before = old?.light ?? 0, sky = run.light > before, ever = run.light > (d.best?.light ?? 0)
    d.flights++
    if (sky) {
      const kept = { light: run.light, code: encode(run.seed, run.log) }
      d.skies[run.seed] = kept; d.order = [...d.order.filter(s => s !== run.seed), run.seed]
      while (d.order.length > KEEP) delete d.skies[d.order.shift()!]
      if (ever) d.best = { ...kept, seed: run.seed }
    }
    this.write(KEY, JSON.stringify(d))
    return { sky, ever, before }
  }
  setSound(on: boolean): void { this.sound = on; this.write(SOUND, on ? 'on' : 'off') }
  private write(key: string, value: string): void { try { localStorage.setItem(key, value) } catch { /* Storage is optional. */ } }
}
