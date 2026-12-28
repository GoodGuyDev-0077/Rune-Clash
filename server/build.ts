import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

/** A hash of what decides a fight, so that every build of the same rules can duel. Line endings differ between computers. */
export function rulesHash(): string {
  const rules = readdirSync(new URL('../src/rules/', import.meta.url)).filter((f) => f.endsWith('.ts')).sort().map((f) => `rules/${f}`)
  const hash = createHash('sha256')
  for (const file of [...rules, 'friend.ts']) hash.update(file).update(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))
  return hash.digest('hex').slice(0, 12)
}
