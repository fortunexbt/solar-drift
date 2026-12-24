import { ahead as lookAhead, moments, search, type Fork } from '../sim/analyst.ts'

/** Asks for the forks of one system, or of whatever moment a tape stops at. */
export interface Ask { id: number; seed: number; log: number[]; depth: number; tries: number; /** Look this many seconds past the end of the tape instead of studying it. */ ahead?: number }
export interface Answer { id: number; depth: number; forks: Fork[]; done: boolean }

addEventListener('message', (e: MessageEvent<Ask>) => {
  const { id, seed, log, depth, tries, ahead } = e.data
  if (ahead) { postMessage({ id, depth, forks: [lookAhead(seed, log, ahead, tries)], done: true } satisfies Answer); return }
  const { found, ends } = moments(seed, log), forks: Fork[] = []
  for (const m of found) if (m.depth === depth) {
    forks.push(search(m, ends[depth], tries))
    postMessage({ id, depth, forks, done: false } satisfies Answer)
  }
  postMessage({ id, depth, forks, done: true } satisfies Answer)
})
