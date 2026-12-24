import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const root = new URL('../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')

it('ships no packages', () => {
  const pack = JSON.parse(read('package.json')) as Record<string, object | undefined>
  for (const kind of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) expect(Object.keys(pack[kind] ?? {}), kind).toEqual([])
  for (const file of readdirSync(new URL('src', root), { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    for (const [, still, late] of read(`src/${file}`).matchAll(/^\s*(?:import|export)\s(?:[^"';]*\sfrom\s*)?["']([^"']+)|\b(?:import|require)\s*\(\s*["']([^"']+)/gm)) {
      expect(still ?? late, `src/${file}`).toMatch(/^\.{1,2}\//)
    }
  }
  expect(read('index.html')).not.toMatch(/<script[^>]+src="(?:https?:)?\/\//)
})
