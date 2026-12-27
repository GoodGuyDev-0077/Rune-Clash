import { expect, test } from 'vitest'
import { FULL, IDLE, newFight, step, type Fight, type FightEvent, type Input } from '../src/rules/fight.ts'
import { BATTLES, STARTERS } from '../src/rules/ladder.ts'
import { createRival, EVEN, styleAt, type Style } from '../src/rules/rival.ts'
import { SPELLS } from '../src/rules/spells.ts'

/** The rival sits in seat 1, against a scripted player. */
function watch(style: Partial<Style>, seed: number, books: [string[], string[]], plan: Record<number, Partial<Input>>, ticks = 300, prepare?: (f: Fight) => void) {
  const fight = newFight(books), rival = createRival({ ...EVEN, ...style }, seed)
  prepare?.(fight)
  const inputs: Input[] = [IDLE], events: (FightEvent & { at: number })[] = []
  for (let t = 1; t <= ticks; t++) {
    inputs[t] = rival(fight, 1)
    for (const e of step(fight, [{ ...IDLE, ...plan[t] }, inputs[t]])) events.push({ ...e, at: t })
  }
  return { inputs, events, first: (type: FightEvent['type'], side: number) => events.find((e) => e.type === type && 'side' in e && e.side === side) }
}
const cast = (page = 0): Partial<Input> => ({ cast: { page, tier: 'steady' } })
const seeds = Array.from({ length: 60 }, (_, i) => i + 1)
/** Too poor to cast, so all it can do is defend. */
const broke = (f: Fight) => { f.fighters[1].mana = -100 * FULL }

test('the same seed plays the same duel, another seed another one', () => {
  const play = (seed: number) => JSON.stringify(watch({}, seed, [STARTERS, STARTERS], { 40: cast(2) }).inputs)
  expect(play(7)).toBe(play(7))
  expect(play(7)).not.toBe(play(8))
})

test('every cast follows a visible drawing, longer for bigger runes', () => {
  for (const [id, least] of [['ember', 18], ['fireball', 36], ['meteor', 63]] as const) {
    const { inputs } = watch({}, 3, [['ember'], [id]], {}, 900, (f) => { f.fighters[1].mana = FULL })
    const at = inputs.findIndex((i) => i.cast)
    expect(at).toBeGreaterThan(least)
    expect(inputs.slice(at - least, at).every((i) => i.drawing)).toBe(true)
  }
})

test('it needs a moment to see a strike coming', () => {
  for (const seed of seeds) {
    const { inputs } = watch({ react: 32, jumpy: 1, guard: 1, parry: 0 }, seed, [['fireball'], ['ember']], { 10: cast() }, 120, broke)
    expect(inputs.findIndex((i) => i.guard)).toBeGreaterThanOrEqual(10 + 24)
  }
})

test('it cannot see what a player could not: a rune waiting in line', () => {
  const run = (plan: Record<number, Partial<Input>>) => watch({}, 5, [['fireball', 'meteor'], STARTERS], plan, 38).inputs
  expect(run({ 10: cast(), 14: cast(1) })).toEqual(run({ 10: cast() }))
})

test('skill shows in throwing strikes back', () => {
  const returned = (style: Partial<Style>) => seeds.filter((seed) => watch(style, seed, [['fireball'], ['ember']], { 10: cast() }, 120, broke).first('parry', 1)).length / seeds.length
  expect(returned({ parry: 1, guard: 0, jumpy: 0, slop: 2 })).toBeGreaterThan(0.9)
  const clumsy = returned({ parry: 1, guard: 0, jumpy: 0, slop: 25 })
  expect(clumsy).toBeGreaterThan(0.1)
  expect(clumsy).toBeLessThan(0.6)
})

test('a jumpy rival falls for a feint', () => {
  const { first, inputs } = watch({ jumpy: 1 }, 4, [['firestorm'], ['ember']], { 10: cast(), 40: { guard: true } }, 70, broke)
  expect(first('drop', 0)?.at).toBe(40)
  expect(inputs[50].guard).toBe(true)
})

test('it answers a grand windup with a quick strike', () => {
  const stopped = seeds.filter((seed) => {
    const { first } = watch({ interrupt: 1, react: 12 }, seed, [['meteor'], ['frost-shard', 'firestorm']], { 10: cast() }, 110, (f) => { f.fighters[0].mana = FULL })
    return first('drop', 0)
  })
  expect(stopped.length / seeds.length).toBeGreaterThan(0.6)
})

test('it feints: a heavy rune dropped to raise the guard', () => {
  const { first } = watch({ feint: 1 }, 2, [['ember'], ['firestorm']], {}, 400)
  expect(first('drop', 1)).toMatchObject({ reason: 'guard' })
})

test('it is cheap to run, and hardly ever casts what it cannot afford', () => {
  let ticks = 0, refused = 0, spent = 0
  const foes = BATTLES.flatMap((b) => b.foes)
  for (const rival of foes) {
    const fight = newFight([STARTERS, rival.book ?? STARTERS]), player = createRival(EVEN, 1), foe = createRival(rival.style, 2)
    while (fight.outcome === null) {
      const a = player(fight, 0), from = performance.now(), b = foe(fight, 1)
      spent += performance.now() - from
      ticks++
      refused += step(fight, [a, b]).filter((e) => e.type === 'refused').length
    }
  }
  expect(spent / ticks).toBeLessThan(0.05)
  expect(refused).toBeLessThan(foes.length * 2)
})

test('it plays any book of one to six pages', () => {
  for (const seed of seeds.slice(0, 20)) for (let size = 1; size <= 6; size++) {
    const book = Array.from({ length: size }, (_, i) => SPELLS[(seed + i * 7) % SPELLS.length].id)
    const { events } = watch(styleAt(1), seed, [['ember'], book], {}, 1800, (f) => { f.fighters[1].health = 60 })
    const used = new Set(events.flatMap((e) => (e.type === 'windup' && e.side === 1 ? [e.spell.id] : [])))
    // Hurt, so that healing is worth something. A fight can be over before all six were shown.
    expect(used.size, book.join()).toBeGreaterThanOrEqual(Math.min(size, 2))
  }
})

test('mana from levels and special duels is counted: it never asks for a spell too early', () => {
  for (const [twist, mana] of [['thin', 0], ['storm', 10]] as const) {
    const power = { health: 0, mana, guard: 0, spells: {} }, fight = newFight([['ember'], ['meteor', 'fireball']], { twist, powers: [power, power] })
    const rival = createRival({ ...styleAt(1), feint: 0 }, 3), events: FightEvent[] = []
    for (let t = 0; t < 1200; t++) events.push(...step(fight, [IDLE, rival(fight, 1)]))
    expect(events.filter((e) => e.type === 'refused'), twist).toEqual([])
    expect(events.some((e) => e.type === 'windup'), twist).toBe(true)
  }
})

test('skill rises smoothly from clumsier than Pip to as good as Vesper', () => {
  const style = (id: string) => BATTLES.find((b) => b.id === id)!.foes[0].style
  const beats = (a: Style, b: Style) => {
    let wins = 0
    for (const seed of seeds) {
      const fight = newFight([STARTERS, STARTERS]), left = createRival(a, seed), right = createRival(b, seed + 1000)
      while (fight.outcome === null) step(fight, [left(fight, 0), right(fight, 1)])
      wins += fight.outcome === 0 ? 1 : fight.outcome === 1 ? 0 : 0.5
    }
    return wins / seeds.length
  }
  expect(beats(styleAt(0), style('pip'))).toBeLessThan(0.45)
  expect(Math.abs(beats(styleAt(1), style('vesper')) - 0.5)).toBeLessThan(0.15)
  for (const skill of [0.25, 0.5, 0.75, 1]) expect(beats(styleAt(skill), styleAt(skill - 0.25)), `${skill}`).toBeGreaterThan(0.6)
}, 60_000)
