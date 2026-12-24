import type { Fork } from '../sim/analyst.ts'
import type { Run } from '../sim/run.ts'
import type { Answer, Ask } from './analyst.worker.ts'

const TRIES = 16

/** The search over one run, done in a worker while the run is still being flown, one system at a time. */
export class Analysis {
  private worker: Worker | null = null
  private id = 0
  forks: Fork[][] = []
  done: boolean[] = []
  onChange: () => void = () => {}

  reset(): void { this.worker?.terminate(); this.worker = null; this.id++; this.forks = []; this.done = [] }
  /** Call when a system ends. */
  study(run: Run): void {
    if (!this.worker) {
      this.worker = new Worker(new URL('./analyst.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<Answer>) => {
        if (e.data.id !== this.id) return
        this.forks[e.data.depth] = e.data.forks; this.done[e.data.depth] = e.data.done
        this.onChange()
      }
    }
    this.worker.postMessage({ id: this.id, seed: run.seed, log: [...run.log], depth: run.depth, tries: TRIES } satisfies Ask)
  }
  /** The most expensive moment of one system, or of the whole run. */
  worst(depth?: number): Fork | null {
    const all = depth === undefined ? this.forks.flat() : this.forks[depth] ?? []
    return all.reduce<Fork | null>((a, f) => f && f.gain > (a?.gain ?? 0) ? f : a, null)
  }
}
