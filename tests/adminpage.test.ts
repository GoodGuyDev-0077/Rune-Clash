import { expect, test } from 'vitest'
import { averageOf, axisTop, countIn, hashOf, placeOf, remarks, troubles, verdictOn } from '../src/admin/logic.ts'
import type { BattleRow, PlayerDetail, SpellRow } from '../src/wire.ts'

const player = (ranked: Partial<PlayerDetail['ranked']>, more: Partial<PlayerDetail> = {}, ink = 0) =>
  ({ rating: 1500, imported: null, progress: { ink }, ranked: { duels: 0, wins: 0, perfects: 0, parries: 0, left: 0, ...ranked }, ...more }) as PlayerDetail
const spell = (duels: number, wins: number): SpellRow => ({ spell: 'ember', name: 'Ember', duels, wins, casts: duels })
const battle = (name: string, reached: number, won: number, tries: number, wins: number): BattleRow => ({ battle: name, name, chapter: 1, reached, won, tries, wins, left: 0, seconds: 60 })

test('an address opens what it was made for', () => {
  const place = placeOf(hashOf('duels', { mode: 'ranked', outcome: '', page: 2 }))
  expect([place.view, place.id, place.query.get('mode'), place.query.has('outcome'), countIn(place.query, 'page')]).toEqual(['duels', null, 'ranked', false, 2])
  expect(placeOf('#players/12')).toMatchObject({ view: 'players', id: 12 })
  expect(placeOf(hashOf('players', { q: 'a&b=#?%' })).query.get('q')).toBe('a&b=#?%')
})

test('an address that means nothing opens the overview', () => {
  for (const hash of ['', '#', '#constructor', '#players/x', '#<img>', '#log/12/3']) expect(placeOf(hash)).toMatchObject({ view: 'overview', id: null })
  expect(placeOf('#log/12').id).toBeNull()
  expect(countIn(placeOf('#log?page=-1').query, 'page')).toBe(0)
})

test('an axis ends at or above the highest value, with a whole number in its middle', () => {
  for (const max of [0, 1, 2, 3, 7, 11, 99, 100, 101, 2345]) {
    const top = axisTop(max)
    expect(top).toBeGreaterThanOrEqual(max)
    expect(top / 2 % 1).toBe(0)
  }
  expect([axisTop(3), axisTop(41), axisTop(100)]).toEqual([4, 60, 100])
})

test('too many perfect runes are pointed out, but only after ten ranked duels', () => {
  expect(remarks(player({ duels: 10, perfects: 0.95 }))).toHaveLength(1)
  expect(remarks(player({ duels: 9, perfects: 1 }))).toEqual([])
  expect(remarks(player({ duels: 50, perfects: 0.9, wins: 0.6 }))).toEqual([])
})

test('a rating from an old save and more ink than there are upgrades are pointed out', () => {
  expect(remarks(player({}, { imported: 1840 }))[0]).toContain('Brought over 1840')
  expect(remarks(player({}, {}, 7000))).toEqual([])
  expect(remarks(player({}, {}, 7001))).toHaveLength(1)
})

test('a spell is only judged after enough duels, and against the average of all books', () => {
  expect([verdictOn(spell(0, 0), 0.5), verdictOn(spell(19, 19), 0.5), verdictOn(spell(20, 19), 0.5)]).toEqual(['never', 'few', 'strong'])
  expect([verdictOn(spell(400, 260), 0.5), verdictOn(spell(400, 260), 0.65), verdictOn(spell(400, 140), 0.5)]).toEqual(['strong', 'usual', 'weak'])
  // 12 of 20 is still luck.
  expect(verdictOn(spell(20, 12), 0.5)).toBe('usual')
  expect([averageOf([spell(100, 60), spell(300, 140)]), averageOf([])]).toEqual([0.5, 0])
})

test('the story names the battle where the most players stop and the one that takes the most tries', () => {
  const rows = [battle('a', 100, 95, 120, 100), battle('b', 95, 60, 100, 60), battle('c', 60, 55, 300, 60), battle('d', 5, 0, 19, 1)]
  expect(troubles(rows)).toEqual({ stop: rows[1], hard: rows[2] })
  expect(troubles([battle('a', 19, 0, 0, 0)])).toEqual({ stop: null, hard: null })
})
