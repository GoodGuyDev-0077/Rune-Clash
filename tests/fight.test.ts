import { expect, test } from 'vitest'
import { CRUMBLE, FULL, IDLE, MANA_RATE, MAX_HEALTH, newFight, NO_POWER, PARRY, revive, step, type Fight, type FightEvent, type Input, type Power, type Side, type Terms } from '../src/rules/fight.ts'
import { SPELLS, spellOf } from '../src/rules/spells.ts'

type Plan = Record<number, Partial<Input>>
const hold = (from: number, to: number, input: Partial<Input>): Plan => Object.fromEntries(Array.from({ length: to - from }, (_, i) => [from + i, input]))
const cast = (page = 0, tier: 'fizzle' | 'steady' | 'perfect' = 'steady') => ({ cast: { page, tier } })

function run(books: [string[], string[]], plans: [Plan, Plan], ticks = 400, prepare?: (f: Fight) => void, terms?: Terms) {
  const fight = newFight(books, terms)
  for (const f of fight.fighters) f.mana = FULL
  prepare?.(fight)
  const log: (FightEvent & { at: number })[] = []
  for (let t = 1; t <= ticks; t++) for (const e of step(fight, [{ ...IDLE, ...plans[0][t] }, { ...IDLE, ...plans[1][t] }])) log.push({ ...structuredClone(e), at: t })
  const find = <T extends FightEvent['type']>(type: T, side?: Side) => log.filter((e) => e.type === type && (side === undefined || ('side' in e && e.side === side))) as (Extract<FightEvent, { type: T }> & { at: number })[]
  return { fight, log, find }
}
const arrival = (id: string) => 1 + spellOf(id).windup + spellOf(id).flight

test('a spell shows itself, flies, and lands when it said it would', () => {
  const { find, fight } = run([['fireball'], ['ember']], [{ 1: cast() }, {}])
  expect(find('windup')[0].at).toBe(1)
  expect(find('hit', 1)[0].at).toBe(arrival('fireball'))
  expect(find('damage', 1)[0].amount).toBe(spellOf('fireball').power)
  expect(find('damage', 1).filter((e) => e.source === 'burn')).toHaveLength(5)
  expect(fight.fighters[0].health).toBe(MAX_HEALTH)
})

test('drawing well hits harder', () => {
  const hit = (tier: 'fizzle' | 'steady' | 'perfect') => run([['firestorm'], ['ember']], [{ 1: cast(0, tier) }, {}]).find('damage', 1)[0].amount
  expect([hit('fizzle'), hit('steady'), hit('perfect')]).toEqual([7, 15, 18])
})

test('a held guard softens a strike and wears down', () => {
  const lands = arrival('firestorm')
  const { find, fight } = run([['firestorm'], ['ember']], [{ 1: cast() }, hold(lands - 60, lands + 1, { guard: true })], lands)
  expect(find('guarded', 1)[0].broken).toBe(false)
  expect(find('damage', 1)[0]).toMatchObject({ amount: 3, source: 'chip' })
  expect(fight.fighters[1].guard).toBeLessThan(FULL * 0.5)
})

test('a last-moment guard throws the strike back, and it can be thrown back again, for less time', () => {
  const lands = arrival('fireball')
  const first = run([['fireball'], ['ember']], [{ 1: cast() }, hold(lands - PARRY + 1, lands + 2, { guard: true })])
  expect(first.find('parry', 1)[0].back).toBe(true)
  expect(first.find('hit', 0)).toHaveLength(1)
  expect(first.find('damage', 1)).toHaveLength(0)

  const back = first.find('hit', 0)[0].at
  const rally = (early: number) => run([['fireball'], ['ember']], [{ 1: cast(), ...hold(back - early, back + 1, { guard: true }) }, hold(lands - 3, lands + 2, { guard: true })])
  expect(rally(PARRY - 2).find('hit', 1)).toHaveLength(1)
  expect(rally(PARRY - 1).find('guarded', 0)).toHaveLength(1)
})

test('mashing the guard does not work: it needs a moment before it rises again', () => {
  const mash: Plan = {}
  for (let t = 1; t < 200; t += 4) Object.assign(mash, hold(t, t + 2, { guard: true }))
  const ups = run([['fireball'], ['ember']], [{}, mash], 200).find('guard', 1).filter((e) => e.up)
  expect(ups.length).toBeLessThan(12)
})

test('a grand strike breaks a held guard, but a last-moment guard still stops it', () => {
  const lands = arrival('meteor')
  const held = run([['meteor'], ['ember']], [{ 1: cast() }, { ...hold(lands - 40, lands + 1, { guard: true }), [lands + 5]: cast() }])
  expect(held.find('guarded', 1)[0].broken).toBe(true)
  expect(held.find('refused', 1)[0].reason).toBe('staggered')
  const timed = run([['meteor'], ['ember']], [{ 1: cast() }, hold(lands - 3, lands + 1, { guard: true })])
  expect(timed.find('parry', 1)[0].back).toBe(false)
  expect(timed.find('damage')).toHaveLength(0)
})

test('hexes slip past guards and wards, but not past the Aegis', () => {
  const lands = arrival('whirlwind')
  expect(run([['whirlwind'], ['ember']], [{ 1: cast() }, hold(lands - 3, lands + 1, { guard: true })]).find('hit', 1)).toHaveLength(1)
  expect(run([['whirlwind'], ['magma-shell']], [{ 1: cast() }, { 1: cast() }]).find('hit', 1)).toHaveLength(1)
  expect(run([['whirlwind'], ['obsidian-aegis']], [{ 1: cast() }, { 1: cast() }]).find('hit', 1)).toHaveLength(0)
})

test('a strike knocks a hex or a grand spell out of the hand, but not an ordinary strike', () => {
  const against = (id: string) => run([['frost-shard'], [id]], [{ 1: cast() }, { 1: cast() }])
  expect(against('whirlwind').find('drop', 1)[0].reason).toBe('hit')
  expect(against('meteor').find('launch', 1)).toHaveLength(0)
  expect(against('firestorm').find('drop')).toHaveLength(0)
})

test('strikes that meet collide, and the stronger flies on weaker', () => {
  const { find } = run([['firestorm'], ['ember']], [{ 1: cast() }, { 34: cast() }])
  expect(find('clash')[0].winner).toBe(find('launch', 0)[0].shot.id)
  expect(find('hit', 1)[0].shot.power).toBe(15 - 2)
  expect(find('hit', 0)).toHaveLength(0)
  expect(run([['ember'], ['ember']], [{ 1: cast() }, { 1: cast() }]).find('clash')[0].winner).toBeNull()
})

test('wards: the wall returns, the shell burns, the tide heals, and each runs out', () => {
  const wall = run([['ember'], ['stone-wall']], [{ 20: cast() }, { 1: cast() }])
  expect(wall.find('absorb', 1)[0].back).toBe(true)
  expect(wall.find('hit', 0)).toHaveLength(1)
  const shell = run([['ember'], ['magma-shell']], [{ 20: cast() }, { 1: cast() }])
  expect(shell.find('status', 0)[0].status).toBe('burn')
  const tide = run([['ember'], ['healing-tide']], [{}, { 1: cast() }], 400, (f) => { f.fighters[1].health = 50 })
  expect(tide.fight.fighters[1].health).toBe(58)
  expect(tide.find('wardEnd', 1)[0]).toMatchObject({ broken: false })
})

test('raising the guard drops the spell, for half its mana', () => {
  const { find, fight } = run([['meteor'], ['ember']], [{ 1: cast(), 30: { guard: true } }, {}], 30, (f) => { f.fighters[0].mana = 60 * 60 })
  expect(find('drop', 0)[0].reason).toBe('guard')
  expect(fight.fighters[0].mana).toBeLessThan(60 * 60 - 20 * 60 + 40 * 11)
})

test('no mana, a resting page: refused, and a rune finished early waits its turn', () => {
  const poor = run([['fireball'], ['ember']], [{ 1: cast() }, {}], 5, (f) => { f.fighters[0].mana = 0 })
  expect(poor.find('refused', 0)[0].reason).toBe('mana')
  const again = run([['fireball'], ['ember']], [{ 1: cast(), 60: cast() }, {}])
  expect(again.find('refused', 0)[0].reason).toBe('rest')
  const chain = run([['fireball', 'ember'], ['ember']], [{ 1: cast(0), 5: cast(1) }, {}])
  expect(chain.find('windup', 0).map((e) => e.at)).toEqual([1, 1 + spellOf('fireball').windup])
})

test('full focus surges the next big spell', () => {
  const { find } = run([['ember', 'firestorm'], ['ember']], [{ 1: cast(0), 60: cast(1) }, {}], 400, (f) => { f.fighters[0].focus = FULL })
  expect(find('windup', 0).map((e) => e.surged)).toEqual([false, true])
  expect(find('hit', 1)[1].shot.power).toBe(22)
})

test('nonsense from the other computer is ignored', () => {
  const bad = [{ page: 'length', tier: 'steady' }, { page: 9, tier: 'steady' }, { page: 0, tier: 'godlike' }, { page: -1, tier: 'steady' }, { page: 0.5, tier: 'steady' }] as unknown as Input['cast'][]
  for (const c of bad) expect(run([['ember'], ['ember']], [{ 1: { cast: c } }, {}], 60).find('windup')).toHaveLength(0)
  expect(() => newFight([['ember', 'ember'], ['ember']])).toThrow()
  expect(() => newFight([['nope'], ['ember']])).toThrow()
})

test('an idle duel still ends', () => {
  const { fight } = run([['ember'], ['ember']], [{}, {}], CRUMBLE + 60 * 60)
  expect(fight.outcome).toBe('draw')
})

/** Small repeatable stream of random player input. */
function player(seed: number) {
  let s = seed
  const next = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  let guarding = 0
  return (): Input => {
    if (guarding > 0) guarding--
    else if (next() < 0.012) guarding = 5 + Math.floor(next() * 40)
    return { guard: guarding > 0, drawing: next() < 0.5, cast: next() < 0.03 ? { page: Math.floor(next() * 6), tier: (['fizzle', 'steady', 'perfect'] as const)[Math.floor(next() * 3)] } : null }
  }
}
const book = (n: number) => Array.from({ length: 6 }, (_, i) => SPELLS[(n * 7 + i * 3) % SPELLS.length].id)

test('two computers that exchange only inputs see the same fight, and neither seat has an edge', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const books: [string[], string[]] = [book(seed), book(seed + 5)]
    const here = newFight(books), there = newFight(books), swapped = newFight([books[1], books[0]])
    const [a, b] = [player(seed), player(seed * 31)]
    for (let t = 0; t < 9000 && here.outcome === null; t++) {
      const inputs: [Input, Input] = [a(), b()]
      step(here, inputs)
      step(there, JSON.parse(JSON.stringify(inputs)))
      step(swapped, [inputs[1], inputs[0]])
      if (here.fighters.some((f) => [f.health, f.mana, f.guard, f.focus].some((n) => !Number.isInteger(n) || n < 0))) throw new Error(`bad number, seed ${seed}`)
    }
    expect(JSON.stringify(there)).toBe(JSON.stringify(here))
    expect(here.outcome).not.toBeNull()
    expect(swapped.outcome).toBe(here.outcome === 'draw' ? 'draw' : here.outcome === 0 ? 1 : 0)
    expect(swapped.fighters.map((f) => f.health)).toEqual(here.fighters.map((f) => f.health).reverse())
  }
})

const power = (more: Partial<Power>): Power => ({ ...NO_POWER, ...more })

test('points give health, mana and guard to the mage who has them, and nothing else changes', () => {
  const { fight } = run([['ember'], ['ember']], [{}, {}], 100, (f) => { for (const each of f.fighters) each.mana = 0 }, { powers: [power({ health: 10, mana: 10, guard: 10 }), NO_POWER] })
  const [strong, plain] = fight.fighters
  expect([plain.health, plain.guard, plain.mana]).toEqual([MAX_HEALTH, FULL, 100 * MANA_RATE])
  expect(strong.health).toBeGreaterThan(MAX_HEALTH)
  expect(strong.guard).toBeGreaterThan(FULL)
  expect(strong.mana).toBe(100 * (MANA_RATE + 1))
  const one = run([['ember'], ['ember']], [{}, {}], 100, (f) => { f.fighters[0].mana = 0 }, { powers: [power({ mana: 3 }), NO_POWER] })
  expect(one.fight.fighters[0].mana).toBe(100 * MANA_RATE + 30)
  expect(newFight([['ember'], ['ember']], { powers: [NO_POWER, NO_POWER], twist: null })).toEqual(newFight([['ember'], ['ember']]))
})

test('guard points give more time to throw back, and a harder return; mana points give shorter rests', () => {
  const lands = arrival('firestorm')
  const thrown = (early: number, guard: number) => run([['firestorm'], ['ember']], [{ 1: cast() }, hold(lands - early, lands + 1, { guard: true })], 400, undefined, { powers: [NO_POWER, power({ guard })] })
  expect(thrown(PARRY + 1, 0).find('parry', 1)).toHaveLength(0)
  expect(thrown(PARRY + 1, 10).find('parry', 1)).toHaveLength(1)
  expect(thrown(3, 0).find('damage', 0)[0].amount).toBe(17)
  expect(thrown(3, 10).find('damage', 0)[0].amount).toBeGreaterThan(17)
  const rested = (mana: number) => run([['meteor'], ['ember']], [{ 1: cast() }, {}], 2, undefined, { powers: [power({ mana }), NO_POWER] }).fight.fighters[0].ready[0]
  expect(rested(1)).toBeLessThan(rested(0))
  expect(rested(10)).toBeLessThan(rested(1))
})

test('healing stops at the full health of the mage at hand', () => {
  const tide = (missing: number) => run([['ember'], ['healing-tide']], [{}, { 1: cast() }], 60, (f) => { f.fighters[1].health -= missing }, { powers: [NO_POWER, power({ health: 10 })] })
  expect(tide(3).fight.fighters[1].health).toBe(tide(0).fight.fighters[1].fullHealth)
  expect(tide(3).find('heal', 1)[0].amount).toBe(3)
})

test('every spell level rests less, the last one hits harder too, and other spells stay as they are', () => {
  const at = (id: string, level: number) => {
    const { find, fight } = run([[id, 'firestorm'], ['maelstrom']], [{ 1: cast() }, {}], 400, undefined, { powers: [power({ spells: level > 1 ? { [id]: level } : {} }), NO_POWER] })
    return { power: find('launch', 0)[0]?.shot.power ?? find('ward', 0).length, ready: fight.fighters[0].ready[0] }
  }
  for (const { id, type } of SPELLS.filter((s) => s.id !== 'firestorm')) {
    const levels = [1, 2, 3, 4, 5].map((level) => at(id, level))
    for (let i = 1; i < 5; i++) expect(levels[i].ready, id).toBeLessThan(levels[i - 1].ready)
    if (type !== 'ward') {
      expect(levels[0].power).toBe(spellOf(id).power)
      // The two smallest only rest less: a whole point would be a quarter of their power.
      if (spellOf(id).power > 4) expect(levels[4].power, id).toBeGreaterThan(levels[0].power)
      else expect(levels[4].power, id).toBe(levels[0].power)
    }
  }
  const other = run([['ember', 'firestorm'], ['ember']], [{ 1: cast(1) }, {}], 400, undefined, { powers: [power({ spells: { ember: 5 } }), NO_POWER] })
  expect(other.find('damage', 1)[0].amount).toBe(spellOf('firestorm').power)
})

test('each twist changes its one rule for both mages', () => {
  const after = (twist: Terms['twist'], ticks = 100) => run([['ember'], ['ember']], [{}, {}], ticks, (f) => { for (const each of f.fighters) each.mana = 0 }, { twist })
  const mana = (twist: Terms['twist']) => after(twist).fight.fighters.map((f) => f.mana / 100)
  expect(mana(null)).toEqual([MANA_RATE, MANA_RATE])
  expect(mana('thin')[0]).toBeLessThan(MANA_RATE)
  expect(mana('storm')[0]).toBeGreaterThan(MANA_RATE)
  expect(after('glass').fight.fighters.map((f) => f.health)).toEqual([MAX_HEALTH / 2, MAX_HEALTH / 2])
  expect(after('crumbling', CRUMBLE).find('damage', 0)[0].at).toBeLessThan(CRUMBLE / 2)
  expect(after(null, CRUMBLE).find('damage')).toHaveLength(0)
  for (const twist of ['thin', 'storm', 'crumbling', 'glass'] as const) {
    const [a, b] = after(twist, CRUMBLE).fight.fighters
    expect(a).toEqual(b)
  }
  // These two only change what is shown, and who comes next.
  for (const twist of ['veiled', 'gauntlet'] as const) expect(newFight([['ember'], ['ember']], { twist })).toEqual(newFight([['ember'], ['ember']]))
})

test('health brought from the duel before', () => {
  const start = (health: number, terms: Terms = {}) => newFight([['ember'], ['ember']], { ...terms, start: health }).fighters.map((f) => f.health)
  expect(start(37)).toEqual([37, MAX_HEALTH])
  expect(start(0)).toEqual([1, MAX_HEALTH])
  expect(start(500)).toEqual([MAX_HEALTH, MAX_HEALTH])
  expect(start(80, { twist: 'glass' })).toEqual([MAX_HEALTH / 2, MAX_HEALTH / 2])
})

test('a fallen mage gets back up under a clear sky, and the duel goes on', () => {
  const { fight } = run([['ember'], ['fireball', 'meteor']], [{}, { 1: cast(0), 2: cast(1) }], 90, (f) => { f.fighters[0].health = 3 })
  expect(fight.outcome).toBe(1)
  fight.shots.push({ id: 99, side: 1, spell: 'ember', tier: 'steady', power: 5, from: fight.tick, lands: fight.tick + 9, rally: 0 })
  const theirs = fight.fighters[1].health
  revive(fight, 0)
  expect(fight.outcome).toBeNull()
  expect(fight.shots).toEqual([])
  expect(fight.fighters.map((f) => [f.casting, f.queued])).toEqual([[null, null], [null, null]])
  expect(fight.fighters[0]).toMatchObject({ health: MAX_HEALTH / 2, guard: FULL, burn: { left: 0 } })
  expect(fight.fighters[1].health).toBe(theirs)
  for (let i = 0; i < 300; i++) step(fight, [IDLE, IDLE])
  expect(fight.fighters[0].health).toBe(MAX_HEALTH / 2)
  // Falling to the crumbling ruin: there is a while to play before it hurts again.
  const late = run([['ember'], ['ember']], [{}, {}], CRUMBLE + 60 * 60, (f) => { f.fighters[0].health = 20 }).fight
  revive(late, 0)
  for (let i = 0; i < 20 * 60; i++) step(late, [IDLE, IDLE])
  expect(late.fighters[0].health).toBe(MAX_HEALTH / 2)
})
