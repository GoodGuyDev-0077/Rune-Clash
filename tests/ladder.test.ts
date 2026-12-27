// The story's battles as a list: what they promise to the map, the dialogue, the models and the grimoire.
import { existsSync } from 'node:fs'
import { expect, test } from 'vitest'
import { IDLE, newFight, PAGES, step } from '../src/rules/fight.ts'
import { BATTLES, STARTERS } from '../src/rules/ladder.ts'
import { createRival } from '../src/rules/rival.ts'
import { RATE, SPELLS, spellOf } from '../src/rules/spells.ts'

const RIVALS = ['pip', 'marrow', 'quill', 'ondine', 'corvane', 'bramm', 'isaura', 'vesper']
const foes = BATTLES.flatMap((b) => b.foes)

test('36 battles in the order of the story', () => {
  const chapters = RIVALS.map((id) => [`${id}-1`, `${id}-2`, `${id}-3`, id])
  expect(BATTLES.map((b) => b.id)).toEqual(['prologue', ...chapters.flat(), 'last-1', 'last-2', 'last'])
  expect(BATTLES.map((b) => b.chapter)).toEqual([0, ...chapters.flatMap((_, i) => Array(4).fill(i + 1)), 9, 9, 9])
  expect(BATTLES.map((b) => b.kind)).toEqual(['lesson', ...chapters.flatMap(() => ['echo', 'echo', 'trial', 'rival']), 'finale', 'finale', 'finale'])
})

test('every foe can be shown and fought', () => {
  for (const { id, foes, twist, line } of BATTLES) {
    expect(foes, id).toHaveLength(twist === 'gauntlet' ? 2 : 1)
    expect(line, id).toMatch(/^[^'—]{10,70}$/)
    for (const { mage, book } of foes) {
      if (mage !== 'page') expect(existsSync(new URL(`../public/models/${mage}.glb`, import.meta.url)), mage).toBe(true)
      if (book) expect(() => newFight([book, book]), id).not.toThrow()
    }
  }
  expect(BATTLES.filter((b) => b.foes.some((f) => !f.book)).map((b) => b.id)).toEqual(['last'])
  for (const id of RIVALS) expect(BATTLES.find((b) => b.id === id)!.foes[0], id).toMatchObject({ mage: id, echo: null })
})

test('foes grow from level 1 to 22, and no two in a row bring the same book', () => {
  expect(foes[0].level).toBe(1)
  expect(foes.at(-1)!.level).toBe(22)
  foes.slice(1).forEach((f, i) => {
    expect(f.level).toBeGreaterThanOrEqual(foes[i].level)
    expect([...(f.book ?? [])].sort()).not.toEqual([...foes[i].book!].sort())
  })
})

test('the first lesson is gentle: strikes and one hex, and time to read before anyone falls', () => {
  const types = BATTLES[0].foes[0].book!.map((id) => spellOf(id).type)
  expect(types.filter((t) => t === 'ward')).toEqual([])
  expect(types.filter((t) => t === 'hex').length).toBeLessThanOrEqual(1)
  for (let seed = 1; seed <= 20; seed++) {
    const fight = newFight([STARTERS, BATTLES[0].foes[0].book!]), isaura = createRival(BATTLES[0].foes[0].style, seed)
    let strikes = 0
    while (fight.outcome === null) strikes += step(fight, [IDLE, isaura(fight, 1)]).filter((e) => e.type === 'launch' && e.shot.spell !== 'steam-veil').length
    expect(fight.tick / RATE, 'someone who does nothing').toBeGreaterThan(50)
    expect(strikes, 'chances to block').toBeGreaterThanOrEqual(6)
  }
})

test('a real choice after every rival, and every page before the last battle, whatever was taken before', () => {
  expect(STARTERS).toHaveLength(PAGES)
  expect(STARTERS.map((id) => spellOf(id).type).sort()).toEqual(['hex', 'strike', 'strike', 'strike', 'strike', 'ward'])
  // Every collection a player could have by now, one page taken each time.
  let owned = new Set([[...STARTERS].sort().join()])
  for (const { id, kind, pages, foes } of BATTLES) {
    expect(kind === 'rival' ? 3 : pages.length, id).toBe(pages.length && new Set(pages).size)
    for (const page of pages) expect(foes.flatMap((f) => f.book), id).toContain(page)
    if (id === 'last') expect([...owned]).toEqual([SPELLS.map((s) => s.id).sort().join()])
    const next = new Set<string>()
    for (const key of owned) {
      const has = key.split(','), fresh = pages.filter((p) => !has.includes(p))
      if (kind === 'rival' && fresh.length < 2) throw new Error(`${id} leaves ${fresh} to someone with ${key}`)
      for (const page of fresh) next.add([...has, page].sort().join())
      if (!fresh.length) next.add(key)
    }
    owned = next
  }
  const early = BATTLES.filter((b) => b.kind !== 'finale').flatMap((b) => b.pages)
  expect(new Set([...STARTERS, ...early]).size).toBe(SPELLS.length)
})
