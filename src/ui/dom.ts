export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing #${id} in index.html`)
  return el as T
}
export const num = (n: number) => Math.round(n).toLocaleString('en')
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
export const suns = (n: number) => n === 1 ? 'one sun' : `${['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n] ?? n} suns`

/** Today's sky has the same number for everyone: the date in UTC, written as digits. */
export function today(now = new Date()): number { return now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate() }
/** Names a sky: a date for daily ones, its number for the rest. */
export function skyName(seed: number): string {
  const y = Math.floor(seed / 10000), m = Math.floor(seed / 100) % 100, d = seed % 100
  const date = new Date(Date.UTC(y, m - 1, d))
  if (seed > 20260000 && seed < 21000000 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d) return `the ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })} sky`
  return `sky ${seed}`
}
