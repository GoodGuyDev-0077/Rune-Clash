import { expect, test } from 'vitest'
import { MAX_RATING, rankOf, rated, skillAt, START_RATING } from '../src/rules/rank.ts'

test('five ranks, three steps each except the last', () => {
  const seen: string[] = []
  for (let r = START_RATING; r < START_RATING + 1100; r++) {
    const { name, step, progress } = rankOf(r)
    expect(progress).toBeGreaterThanOrEqual(0)
    expect(progress).toBeLessThanOrEqual(1)
    if (seen.at(-1) !== `${name} ${step}`) seen.push(`${name} ${step}`)
  }
  expect(seen).toEqual([...['Apprentice', 'Adept', 'Magister', 'Archmage'].flatMap((n) => [1, 2, 3].map((s) => `${n} ${s}`)), 'Ninth Circle null'])
  expect(rankOf(START_RATING)).toEqual({ name: 'Apprentice', step: 1, progress: 0 })
  expect(rankOf(0)).toEqual(rankOf(START_RATING))
})

test('whole numbers, a floor, and half for the computer', () => {
  const middle = START_RATING + 400
  for (const theirs of [START_RATING, middle, middle + 137, MAX_RATING]) for (const bot of [false, true]) {
    const [lose, draw, win] = (['lose', 'draw', 'win'] as const).map((o) => rated(middle, theirs, o, bot) - middle)
    for (const change of [lose, draw, win]) expect(Number.isInteger(change)).toBe(true)
    expect(win).toBeGreaterThan(0)
    expect(lose).toBeLessThanOrEqual(0)
    expect(draw).toBeLessThan(win)
    if (bot) {
      expect(win).toBeLessThanOrEqual(Math.ceil((rated(middle, theirs, 'win', false) - middle) / 2))
      expect(-lose).toBeLessThanOrEqual(Math.ceil((middle - rated(middle, theirs, 'lose', false)) / 2))
    }
  }
  expect(rated(START_RATING, START_RATING, 'lose', false)).toBe(START_RATING)
  expect(rated(MAX_RATING, MAX_RATING, 'win', false)).toBe(MAX_RATING)
  expect(rated(middle, middle + 200, 'win', false)).toBeGreaterThan(rated(middle, middle, 'win', false))
})

/** Won duels against equals until Archmage, for someone who wins `wins` of every `of`. */
function toArchmage(wins: number, of: number): number {
  let rating = START_RATING
  let won = 0
  for (let i = 0; rankOf(rating).name !== 'Archmage'; i++) {
    const win = i % of < wins
    if (win) won++
    rating = rated(rating, rating, win ? 'win' : 'lose', false)
  }
  return won
}

test('Archmage takes about fifty won duels', () => {
  const needed = [toArchmage(1, 1), toArchmage(2, 3), toArchmage(3, 5), toArchmage(1, 2)]
  expect(needed[1]).toBeGreaterThanOrEqual(40)
  expect(needed[2]).toBeLessThanOrEqual(60)
})

test('the stand-in plays better the higher the rating', () => {
  expect(skillAt(START_RATING)).toBeCloseTo(0.1)
  expect(skillAt(START_RATING + 480)).toBeCloseTo(0.55)
  expect(skillAt(MAX_RATING)).toBeCloseTo(1)
  expect(skillAt(MAX_RATING)).toBeLessThanOrEqual(1)
  expect(skillAt(0)).toBeCloseTo(0.1)
})
