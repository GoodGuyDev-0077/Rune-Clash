import { expect, test } from 'vitest'
import { newFight, step } from '../src/rules/fight.ts'
import { earn, levelOf, powerAt } from '../src/rules/growth.ts'
import { BATTLES, STARTERS } from '../src/rules/ladder.ts'
import { createRival, EVEN, type Style } from '../src/rules/rival.ts'
import { RATE, SPELLS, spellOf, type Spell } from '../src/rules/spells.ts'

let state = 1
const random = () => (state = (state * 48271) % 2147483647) / 2147483647
const pick = (from: Spell[], count: number) => {
  const left = from.map((s) => s.id)
  return Array.from({ length: count }, () => left.splice(Math.floor(random() * left.length), 1)[0])
}
const kind = (type: Spell['type'], weight?: Spell['weight']) => SPELLS.filter((s) => s.type === type && (!weight || s.weight === weight))
/** Something of everything, as a sensible player would pack. */
const mixed = () => [...pick(kind('strike', 'quick'), 2), ...pick(kind('strike', 'normal'), 2), ...pick(kind('ward'), 1), ...pick(kind('hex'), 1)]

type Mage = [book: string[], style: Style]
let seed = 0
function duel(a: Mage, b: Mage) {
  const fight = newFight([a[0], b[0]])
  const [left, right] = [createRival(a[1], ++seed), createRival(b[1], ++seed)]
  while (fight.outcome === null) step(fight, [left(fight, 0), right(fight, 1)])
  return { score: fight.outcome === 'draw' ? 0.5 : 1 - fight.outcome, seconds: fight.tick / RATE }
}
/** Average score of the first mage, and average length. */
function many(count: number, a: () => Mage, b: () => Mage) {
  let score = 0, seconds = 0
  for (let i = 0; i < count; i++) {
    const result = duel(a(), b())
    score += result.score / count
    seconds += result.seconds / count
  }
  return { score, seconds }
}
const even = (): Mage => [mixed(), EVEN]

test('a duel between equals is fair and lasts about a minute', () => {
  const { score, seconds } = many(160, even, even)
  expect(Math.abs(score - 0.5)).toBeLessThan(0.12)
  expect(seconds).toBeGreaterThan(45)
  expect(seconds).toBeLessThan(100)
}, 60_000)

test('every spell is worth bringing', () => {
  // How often a random book wins when it holds the spell, over random tastes. 1200 duels put the error near 1.9 points.
  const tally = new Map(SPELLS.map((s) => [s.id, { games: 0, wins: 0 }]))
  const taste = (): Style => {
    const style = { ...EVEN }
    for (const key of ['guard', 'parry', 'interrupt', 'quick', 'normal', 'grand', 'ward', 'hex'] as const) style[key] *= 0.6 + 0.8 * random()
    return style
  }
  for (let i = 0; i < 1200; i++) {
    const books = [pick(SPELLS, 6), pick(SPELLS, 6)]
    const { score } = duel([books[0], taste()], [books[1], taste()])
    books.forEach((book, side) => book.forEach((id) => {
      const t = tally.get(id)!
      t.games++
      t.wins += side === 0 ? score : 1 - score
    }))
  }
  const rates = [...tally].map(([id, t]) => [id, Math.round((100 * t.wins) / t.games)] as const)
  expect(rates.filter(([, rate]) => rate < 42 || rate > 58)).toEqual([])
}, 60_000)

test('one-sided play loses to mixed play', () => {
  const quick = kind('strike', 'quick').map((s) => s.id)
  expect(many(150, () => [mixed(), { ...EVEN, guard: 1, parry: 0, jumpy: 1 }], even).score, 'always guarding').toBeLessThan(0.42)
  expect(many(150, () => [quick, EVEN], even).score, 'only quick spells').toBeLessThan(0.45)
  expect(many(150, () => [mixed(), { ...EVEN, guard: 0, parry: 0, jumpy: 0 }], even).score, 'never guarding').toBeLessThan(0.3)
}, 60_000)

/**
 * How often each battle is won by someone who gets better along the way, from a newcomer to a little above EVEN.
 * They have the level and the pages that winning every battle once brings, and pack a sensible book from those pages.
 */
function climb(count: number) {
  const first: Style = { ...EVEN, react: 28, draw: 150, pause: 35, fizzle: 0.3, perfect: 0.05, guard: 0.35, parry: 0.08, slop: 14, jumpy: 0.2, interrupt: 0.2, feint: 0 }
  const last: Style = { ...EVEN, react: 15, draw: 95, pause: 12, fizzle: 0.1, perfect: 0.3, slop: 8, interrupt: 0.75 }
  const known = [...STARTERS]
  let xp = 0
  return BATTLES.map(({ id, kind, foes, twist, pages }, i) => {
    const style = { ...EVEN }, level = levelOf(xp)
    for (const key of Object.keys(style) as (keyof Style)[]) style[key] = first[key] + ((last[key] - first[key]) * i) / (BATTLES.length - 1)
    // Without the marks a player has to guess whether a spell is worth interrupting.
    if (twist === 'veiled') style.interrupt /= 2
    let wins = 0
    for (let n = 0; n < count; n++) {
      const some = (count: number, fits: (s: Spell) => boolean) => pick(known.map(spellOf).filter(fits), count)
      const book = [
        ...some(2, (s) => s.type === 'strike' && s.weight === 'quick'), ...some(2, (s) => s.type === 'strike' && s.weight !== 'quick'),
        ...some(1, (s) => s.type === 'ward'), ...some(1, (s) => s.type === 'hex'),
      ]
      let start: number | undefined
      const won = foes.every((foe) => {
        const theirs = foe.book ?? book
        const fight = newFight([book, theirs], { powers: [powerAt(level, book), powerAt(foe.level, theirs)], twist, start })
        const [me, them] = [createRival(style, ++seed), createRival(foe.style, ++seed)]
        while (fight.outcome === null) step(fight, [me(fight, 0), them(fight, 1)])
        start = fight.fighters[0].health
        return fight.outcome === 0
      })
      if (won) wins++
    }
    xp += earn({ mode: 'story', outcome: 'win', level: foes[0].level, hard: false }).xp
    const fresh = pages.filter((page) => !known.includes(page))
    if (fresh.length) known.push(fresh[i % fresh.length])
    return { id, kind, score: wins / count }
  })
}

test('the story gets harder like a gentle saw: every rival is a peak, and the next chapter starts easier', () => {
  const battles = climb(100)
  // 100 duels put the error of one battle near 5 points, so single battles get some room and averages little.
  const bands = { lesson: [0.88, 1], echo: [0.65, 0.85], trial: [0.65, 0.85], rival: [0.45, 0.65], finale: [0.4, 0.5] }
  for (const { id, kind, score } of battles) {
    expect(score, id).toBeGreaterThan(bands[kind][0] - 0.12)
    expect(score, id).toBeLessThan(bands[kind][1] + 0.12)
  }
  const mean = (some: typeof battles) => some.reduce((sum, b) => sum + b.score, 0) / some.length
  for (const kind of ['echo', 'trial', 'rival', 'finale'] as const) {
    expect(mean(battles.filter((b) => b.kind === kind)), kind).toBeGreaterThan(bands[kind][0])
    expect(mean(battles.filter((b) => b.kind === kind)), kind).toBeLessThan(bands[kind][1])
  }
  const chapters = Array.from({ length: 8 }, (_, i) => battles.slice(1 + 4 * i, 5 + 4 * i))
  for (const chapter of chapters) expect(chapter[3].score, chapter[3].id).toBeLessThan(mean(chapter.slice(0, 3)))
  // Two chapters at a time, from the first to the last.
  const pairs = [0, 2, 4, 6].map((i) => mean([...chapters[i], ...chapters[i + 1]]))
  for (let i = 1; i < 4; i++) expect(pairs[i], `chapters ${2 * i + 1} and ${2 * i + 2}`).toBeLessThan(pairs[i - 1] + 0.02)
  expect(pairs[3]).toBeLessThan(pairs[0] - 0.05)
}, 120_000)
