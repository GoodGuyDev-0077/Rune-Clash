// The numbers the book shows for a spell's level are the ones a fight really uses.
import { expect, test } from 'vitest'
import { spellOf } from '../src/rules/spells.ts'
import { atLevel, growthWaiting } from '../src/ui/grimoire.ts'
import type { Progress } from '../src/types.ts'

test('a level adds power and shortens the rest, for strikes, volleys and wards', () => {
  for (const id of ['ember', 'ember-volley', 'stone-wall']) {
    const s = spellOf(id)
    expect(atLevel(s, 1)).toEqual({ power: s.power, rest: s.rest })
    expect(atLevel(s, 5).power).toBeGreaterThan(s.power)
    expect(atLevel(s, 5).rest).toBeLessThan(s.rest)
  }
})

test('the sign shows only for points to spend or an upgrade within reach', () => {
  const p = { xp: 0, ink: 0, known: ['ember'], spells: {}, points: { health: 0, mana: 0, guard: 0 } } as unknown as Progress
  expect(growthWaiting(p)).toBe(false)
  expect(growthWaiting({ ...p, ink: 30 })).toBe(true)
  expect(growthWaiting({ ...p, xp: 40 })).toBe(true)
})
