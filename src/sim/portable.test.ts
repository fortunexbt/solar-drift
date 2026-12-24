import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CLASSES, css } from './stars.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')

describe('files that decide a run', () => {
  it('use no arithmetic a browser may round its own way', () => {
    for (const file of ['bodies', 'det', 'geometry', 'perks', 'replay', 'run', 'systems']) {
      const bad = read(`./${file}.ts`).match(/\*\*|Math\.(?!sqrt|abs|min|max|floor|round|imul|sign)\w+/g)
      expect(bad, file).toBeNull()
    }
  })
})

describe('the stylesheet', () => {
  it('takes its colours from Planck\u2019s law', () => {
    const sheet = read('../style.css'), found = [...sheet.matchAll(/--k(\d+): (#[0-9a-f]{6})/g)]
    expect(found.length).toBeGreaterThan(4)
    for (const [, kelvin, hex] of found) expect(hex, kelvin).toBe(css(Number(kelvin)))
    expect(CLASSES.map(c => c.temp)).toEqual([...CLASSES.map(c => c.temp)].sort((a, b) => a - b))
  })
})
