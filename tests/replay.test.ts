import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { CRUMBLE, IDLE, MAX_POINTS, newFight, NO_POWER, step, type FightEvent, type Input, type Power } from '../src/rules/fight.ts'
import { powerAt } from '../src/rules/growth.ts'
import { STARTERS } from '../src/rules/ladder.ts'
import { createLockstep, mirror } from '../src/rules/lockstep.ts'
import { createRecorder, createReferee, MAX_TICKS, openBotDuel, replayBot, type Tally } from '../src/rules/replay.ts'
import { createRival, EVEN, fade, styleAt } from '../src/rules/rival.ts'

const BOOK = ['frost-shard', 'ice-lance', 'stone-wall', 'whirlwind', 'quagmire', 'maelstrom']
const side = (book: string[], level: number, rating = 1000, power: Power = powerAt(level, book)) => ({ name: 'A', level, rating, book, power, mage: 'pip' })
const duelOf = (seed: number, rating = 1000 + seed * 90) => ({ seed, me: side(STARTERS, 1 + seed), bot: side(BOOK, 1 + seed, rating) })

/** What the game does in a duel with a bot. */
function play(duel: ReturnType<typeof duelOf>, mind: (fight: ReturnType<typeof openBotDuel>['fight']) => Input) {
  const { fight, think } = openBotDuel(duel), record = createRecorder(), seen: FightEvent[] = []
  while (fight.outcome === null) seen.push(...step(fight, [record.add(mind(fight)), think(fight, 1)]))
  return { fight, seen, moves: record.moves }
}
function player(seed: number, style = EVEN) {
  const mind = createRival(style, seed)
  return (fight: Parameters<typeof mind>[0]) => mind(fight, 0)
}
const count = (events: FightEvent[], side: number): Omit<Tally, 'health'> => {
  const cast = events.flatMap((e) => (e.type === 'windup' && e.side === side ? [e] : []))
  return {
    runes: cast.length, perfects: cast.filter((e) => e.tier === 'perfect').length, parries: events.filter((e) => e.type === 'parry' && e.side === side).length,
    casts: cast.reduce<Record<string, number>>((all, { spell }) => ({ ...all, [spell.id]: (all[spell.id] ?? 0) + 1 }), {}),
  }
}

test('a duel with a bot runs again from its moves, and is counted', () => {
  const outcomes = new Set()
  for (let seed = 1; seed <= 10; seed++) {
    const duel = duelOf(seed), { fight, seen, moves } = play(duel, player(seed + 50, seed % 2 ? EVEN : styleAt(0)))
    const again = replayBot(JSON.parse(JSON.stringify(duel)), JSON.parse(JSON.stringify(moves)))!
    expect([again.outcome, again.ticks]).toEqual([fight.outcome, fight.tick])
    again.sides.forEach((tally, s) => expect(tally).toEqual({ ...count(seen, s), health: Math.round((100 * fight.fighters[s].health) / fight.fighters[s].fullHealth) }))
    outcomes.add(again.outcome)
  }
  expect(outcomes.size).toBeGreaterThan(1)
})

test('moves that are none, or that lead to no end, are refused', () => {
  const duel = duelOf(3), { moves } = play(duel, player(9))
  expect(replayBot(duel, moves)).not.toBeNull()
  for (const bad of [
    null, 'x', {}, [], [0], [0, 1], moves.slice(0, -2), moves.slice(0, -1), [99, ...moves.slice(1)], [0, 0, ...moves], [0, -1, ...moves], [0, 0.5, ...moves],
    ['0', ...moves.slice(1)], [0, null, ...moves], [0, '9', ...moves], Array(2 * MAX_TICKS + 2).fill(1),
  ]) expect(replayBot(duel, bad)).toBeNull()
  // Far more than a duel has room for costs no more than one duel, and it is lost.
  expect(replayBot(duel, [0, 1e15])?.outcome).toBe(1)
})

test('the longest duel ends long before the limit', () => {
  // Two mages who do nothing but heal, with everything that levels bring.
  const book = ['healing-tide'], power = { health: MAX_POINTS, mana: MAX_POINTS, guard: MAX_POINTS, spells: { 'healing-tide': 5 } }
  const fight = newFight([book, book], { powers: [power, power] }), heal: Input = { ...IDLE, cast: { page: 0, tier: 'perfect' } }
  while (fight.outcome === null) step(fight, [heal, heal])
  expect(fight.tick).toBeGreaterThan(CRUMBLE)
  expect(fight.tick).toBeLessThan(MAX_TICKS * 0.8)
})

/** Two games, and between them somebody who listens. Every message passes the referee before it gets to the other game. */
function duelOfTwo(seed: number, delay: number, tamper = (_side: 0 | 1, inputs: number[]) => inputs) {
  const books: [string[], string[]] = [STARTERS, BOOK], powers = [powerAt(seed, STARTERS), NO_POWER] as const
  const referee = createReferee(books, delay, powers), seen: FightEvent[] = []
  const sides = ([0, 1] as const).map((seat) => {
    const mind = createRival(EVEN, seed * 10 + seat), game = createLockstep(books, seat, delay, powers)
    return { game, read: () => mind(game.fight, 0), post: [] as number[][] }
  })
  for (let frame = 0; sides.some((s) => s.game.fight.outcome === null) && frame < 60_000; frame++) for (const seat of [0, 1] as const) {
    const me = sides[seat], friend = sides[1 - seat]
    if (frame % 300 < 30 && seat === seed % 2) continue // now and then one freezes
    if (frame % 3) while (friend.post.length) me.game.receive(friend.post.shift())
    const inputs = tamper(seat, me.game.advance(seat ? 1.3 : 0.8, me.read, (_, events) => { if (seat === 0) seen.push(...structuredClone(events)) }))
    if (!inputs.length) continue
    if (referee.outcome === null) referee.receive(seat, inputs)
    me.post.push(inputs)
    // Whoever has seen the end may hang up at once: the referee has it already.
    if (me.game.fight.outcome !== null) expect(referee.outcome).not.toBeNull()
  }
  return { referee, games: sides.map((s) => s.game), seen }
}

test('the referee between two games sees the same duel as both of them', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const { referee, games: [a, b], seen } = duelOfTwo(seed, 2 + seed)
    const { outcome, ticks, sides } = referee.replay()
    expect(outcome).not.toBeNull()
    expect([outcome, ticks]).toEqual([a.fight.outcome, a.fight.tick])
    expect(mirror(b.fight)).toEqual(a.fight)
    expect(sides.map(({ health: _, ...rest }) => rest)).toEqual([count(seen, 0), count(seen, 1)])
  }
})

test('the referee takes no inputs that the other game would not take, and no fight but the real one', () => {
  const books: [string[], string[]] = [['ember'], ['ember']]
  const fresh = () => createReferee(books, 5, [NO_POWER, NO_POWER])
  for (const bad of [[99], ['0'], [null], [-1], [1.5], [{}], Array(31).fill(0)]) {
    const referee = fresh()
    referee.receive(1, Array(5).fill(0))
    // The first five of them wait until they count.
    expect(() => { referee.receive(0, bad); referee.receive(0, Array(6).fill(0)); referee.receive(1, Array(6).fill(0)) }, JSON.stringify(bad)).toThrow()
  }
  let sent = 0
  expect(() => duelOfTwo(1, 5, (seat, inputs) => (seat === 1 && (sent += inputs.length) > 200 ? inputs.map((n) => (n >= 100 ? n + 100 : n)) : inputs))).toThrow('differ')
})

test('nothing that decides a fight rounds in its own way in every engine', () => {
  for (const file of ['fight', 'rival', 'lockstep', 'replay', 'growth', 'rank']) {
    const code = readFileSync(new URL(`../src/rules/${file}.ts`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
    // The rating itself is only ever worked out on the server.
    const found = code.match(/\*\*|Math\.(pow|exp|log|sin|cos|tan|atan|hypot|cbrt|random)\w*/g) ?? []
    expect(found, file).toEqual(file === 'rank' ? ['**'] : [])
  }
})

test('waiting costs a spell about what it always did', () => {
  for (const share of [0.3, 0.6, 0.9, 1]) for (let seconds = 0; seconds < 8; seconds += 0.05) expect(Math.abs(fade(share, seconds) / share ** seconds - 1)).toBeLessThan(0.06)
  for (let seconds = 0; seconds < 8; seconds += 0.05) expect(Math.abs(fade(0.6, seconds) / 0.6 ** seconds - 1)).toBeLessThan(0.01)
})
