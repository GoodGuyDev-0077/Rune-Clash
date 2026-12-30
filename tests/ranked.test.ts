import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { Accounts } from '../server/accounts.ts'
import { rulesHash } from '../server/build.ts'
import type { Db } from '../server/db.ts'
import { answerer, Refusal } from '../server/http.ts'
import { ranked, type Contender, type Ended } from '../server/ranked.ts'
import { relay } from '../server/relay.ts'
import { callFriend, findOpponent, type Hand } from '../src/friend.ts'
import { cleanProgress, VERSION } from '../src/progress.ts'
import { IDLE, step, type Fight, type Input } from '../src/rules/fight.ts'
import { createLockstep } from '../src/rules/lockstep.ts'
import { rated } from '../src/rules/rank.ts'
import { createRecorder, openBotDuel } from '../src/rules/replay.ts'
import { createRival, EVEN, styleAt } from '../src/rules/rival.ts'
import { spellOf } from '../src/rules/spells.ts'
import { testDb } from './arena.ts'
import type { Board, BotDuel, Rated, Refused, Side } from '../src/wire.ts'

vi.stubGlobal('WebSocket', class extends WebSocket {
  constructor(url: string) {
    super(url)
    this.on('error', () => {})
  }
})

const build = rulesHash()
const real = testDb()
let down = false
const broken = () => Promise.reject(new Error('The database is gone'))
const db: Db = { query: (sql, values) => (down ? broken() : real.query(sql, values)), together: (work) => (down ? broken() : real.together(work)), close: () => real.close() }

/** Stands in for server/accounts.ts. A token is the player's id. */
const people = {
  who: async (token) => { if (!token || !/^\d+$/.test(token)) throw new Refusal('signedOut', 'Sign in'); return Number(token) },
  me: async (id) => {
    const [p] = await db.query('select * from players where id = $1', [id])
    return { id, name: p.name, rating: p.rating, progress: p.progress, ban: p.banned_until > new Date() ? { until: null, reason: p.ban_reason } : null } as never
  },
  played: async (id) => { await db.query('insert into active (day, player) values (current_date, $1) on conflict do nothing', [id]) },
} satisfies Partial<Accounts> as unknown as Accounts

const ladder = ranked(db, people)
const handle = answerer(ladder.routes)
const server = createServer((request, response) => handle(request, response, () => response.end()))
server.keepAliveTimeout = 120_000
const line = relay(server, ladder)
beforeAll(async () => {
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up))
  vi.stubGlobal('location', { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
  await db.query('select 1')
})
afterAll(async () => {
  line.close()
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
  await db.close()
})

let players = 0
async function player(rating = 1000, xp = 0, more: object = {}): Promise<number> {
  const name = `Mage ${++players}`, { name: _, rating: __, ...progress } = cleanProgress({ version: VERSION, xp, ...more })
  const [{ id }] = await db.query('insert into players (name, progress, rating) values ($1, $2::jsonb, $3) returning id', [name, JSON.stringify(progress), rating])
  return id
}
async function call<T = any>(id: number | null, method: string, path: string, body?: object): Promise<{ status: number; body: T }> {
  const response = await fetch(`${location.origin}/api${path}`, { method, body: body && JSON.stringify(body), headers: id ? { authorization: `Bearer ${id}` } : {} })
  return { status: response.status, body: await response.json() }
}
const ban = (id: number, days = 1) => db.query(`update players set banned_until = now() + make_interval(days => $2), ban_reason = 'Cheating' where id = $1`, [id, days])
const standing = async (id: number) => (await db.query('select rating, duels, wins from players where id = $1', [id]))[0]
const duelsOf = (id: number) => db.query('select * from duels where player = $1 or foe = $1 order by id', [id])
/** As if the duel had begun this long ago. */
const age = (id: number, seconds: number) => db.query(`update duels set at = now() - make_interval(secs => $2) where id = $1`, [id, seconds])

// ---- duels with a bot ----

async function bot(id: number): Promise<BotDuel> {
  const { status, body } = await call<BotDuel>(id, 'POST', '/ranked/bot', { build })
  expect(status).toBe(200)
  return body
}
/** Plays it as the game does. */
function play(duel: BotDuel, style = EVEN): { moves: number[]; fight: Fight } {
  const { fight, think } = openBotDuel(duel), mind = createRival(style, 7), record = createRecorder()
  while (fight.outcome === null) step(fight, [record.add(mind(fight, 0)), think(fight, 1)])
  return { moves: record.moves, fight }
}
const outcomes = { 0: 'win', 1: 'lose', draw: 'draw' } as const

test('a duel with a bot counts as its moves say, once, whatever else is claimed', async () => {
  const id = await player(1200, 500), duel = await bot(id)
  expect(duel.me).toMatchObject({ rating: 1200, level: 8, name: expect.stringMatching(/^Mage/) })
  expect(duel.bot).toMatchObject({ rating: 1200, level: 8 })
  expect(duel.bot.book.map((page) => spellOf(page).id)).toHaveLength(6)
  const { moves, fight } = play(duel), outcome = outcomes[fight.outcome!]
  const send = (body: object) => call(id, 'POST', `/ranked/bot/${duel.id}`, body)
  expect(await send({ moves })).toMatchObject({ status: 400, body: { error: 'invalid' } }) // too fast
  await age(duel.id, 300)
  for (const bad of [{}, { outcome: 'win' }, { moves: 'win' }, { moves: moves.slice(0, -4) }, { moves: [0, 1] }]) expect(await send(bad)).toMatchObject({ status: 400 })
  expect(await standing(id)).toEqual({ rating: 1200, duels: 0, wins: 0 })

  const after = rated(1200, 1200, outcome, true)
  const both = await Promise.all([send({ moves, outcome: 'win' }), send({ moves })]) // the same moves twice at once
  expect(both.map((b) => b.status).sort()).toEqual([200, 404])
  expect(both.find((b) => b.status === 200)!.body).toEqual({ outcome, before: 1200, after })
  expect(await send({ moves })).toMatchObject({ status: 404, body: { error: 'missing' } })
  expect(await standing(id)).toEqual({ rating: after, duels: 1, wins: outcome === 'win' ? 1 : 0 })
  const [row] = await duelsOf(id)
  expect(row).toMatchObject({ mode: 'ranked', bot: true, ended: 'done', outcome, before: 1200, after, foe: null, foe_name: duel.bot.name, terms: null, level: 8, foe_level: 8, seconds: Math.round(fight.tick / 60), book: duel.me.book, foe_book: duel.bot.book })
  expect(Object.values<number>(row.casts).reduce((a, b) => a + b)).toBe(row.runes)
  expect(await db.query('select player from active where player = $1', [id])).toHaveLength(1)
})

test('a clumsy player loses, and nobody can finish for somebody else', async () => {
  const id = await player(1900), thief = await player()
  const duel = await bot(id), { moves } = play(duel, styleAt(0))
  await age(duel.id, 300)
  expect(await call(thief, 'POST', `/ranked/bot/${duel.id}`, { moves })).toMatchObject({ status: 404 })
  expect(await call(thief, 'POST', `/ranked/bot/${duel.id}`, { moves: [] })).toMatchObject({ status: 404 })
  for (const nonsense of ['x', '-1', '1e3', '99999999999999999999']) expect((await call(id, 'POST', `/ranked/bot/${nonsense}`, { moves })).status).toBe(404)
  expect((await call<Rated>(id, 'POST', `/ranked/bot/${duel.id}`, { moves })).body).toEqual({ outcome: 'lose', before: 1900, after: rated(1900, 1900, 'lose', true) })
})

test('giving up is a loss at once', async () => {
  const id = await player(1500), duel = await bot(id)
  const after = rated(1500, 1500, 'lose', true)
  expect(await call(id, 'POST', `/ranked/bot/${duel.id}`, { moves: [] })).toEqual({ status: 200, body: { outcome: 'lose', before: 1500, after } })
  expect(await duelsOf(id)).toMatchObject([{ ended: 'left', outcome: 'lose', before: 1500, after, terms: null }])
  expect(await standing(id)).toEqual({ rating: after, duels: 1, wins: 0 })
  expect((await call(id, 'POST', `/ranked/bot/${duel.id}`, { moves: play(duel).moves })).status).toBe(404)
})

test('a duel that nobody finished is lost: with the next bot, or after an hour', async () => {
  const id = await player(1500), first = await bot(id), second = await bot(id)
  const once = rated(1500, 1500, 'lose', true)
  expect(second.me.rating).toBe(once)
  expect((await duelsOf(id)).map((d) => [d.id, d.ended, d.outcome])).toEqual([[first.id, 'left', 'lose'], [second.id, 'open', null]])
  await call(id, 'POST', '/ranked/ticket', { build })
  expect((await duelsOf(id))[1].ended).toBe('open')
  await age(second.id, 3601)
  expect((await call(id, 'POST', `/ranked/bot/${second.id}`, { moves: play(second).moves })).status).toBe(404)
  expect(await standing(id)).toEqual({ rating: rated(once, once, 'lose', true), duels: 2, wins: 0 })
  expect((await duelsOf(id))[1]).toMatchObject({ ended: 'left', outcome: 'lose' })
})

test('what a player won in the meantime stays when a bot duel ends', async () => {
  const id = await player(1500), duel = await bot(id)
  await db.query('update players set rating = 1600 where id = $1', [id])
  const { body } = await call<Rated>(id, 'POST', `/ranked/bot/${duel.id}`, { moves: [] })
  expect(body).toEqual({ outcome: 'lose', before: 1600, after: 1600 + rated(1500, 1500, 'lose', true) - 1500 })
})

test('no ticket and no bot for strangers, the banned, old games and those in a great hurry', async () => {
  const id = await player(), barred = await player()
  await ban(barred)
  for (const what of ['ticket', 'bot']) {
    expect(await call(null, 'POST', `/ranked/${what}`, { build })).toMatchObject({ status: 401 })
    expect(await call(id, 'POST', `/ranked/${what}`, { build: 'old' })).toMatchObject({ status: 400, body: { error: 'invalid', message: expect.stringMatching(/Reload/) } })
    expect(await call<Refused>(barred, 'POST', `/ranked/${what}`, { build })).toMatchObject({ status: 403, body: { error: 'banned', ban: { until: null, reason: 'Cheating' } } })
  }
  let last = 200
  for (let i = 0; i < 12; i++) last = (await call(id, 'POST', '/ranked/bot', { build: 'old' })).status
  expect(last).toBe(429)
})

// ---- the umpire ----

async function contender(id: number): Promise<Contender> {
  const { body } = await call(id, 'POST', '/ranked/ticket', { build })
  return (await ladder.redeem(body.ticket))!
}
const handOf = (side: Side, more: object = {}): string => JSON.stringify({ ...side, ready: true, ...more })

/** Two players and the umpire, without a line between them. */
async function meeting(ratings = [1000, 1000]) {
  const ids = [await player(ratings[0], 300), await player(ratings[1])]
  const pair = [await contender(ids[0]), await contender(ids[1])] as [Contender, Contender]
  const calls: [Ended, [string, string]][] = []
  const umpire = ladder.umpire(pair, (...news) => calls.push(news))
  const minds = [createRival(EVEN, 11), createRival(EVEN, 12)]
  const games = ([0, 1] as const).map((seat) => createLockstep([pair[0].side.book, pair[1].side.book], seat, 4, [pair[0].side.power, pair[1].side.power]))
  return {
    ids, pair, umpire, games,
    begin() {
      expect([umpire.hear(0, '{"build":"x"}'), umpire.hear(0, handOf(pair[0].side)), umpire.hear(1, handOf(pair[1].side)), umpire.hear(0, '{"start":4}')]).toEqual([true, true, true, true])
    },
    /** Until the end, or for so many rounds. */
    fight(rounds = Infinity) {
      for (let i = 0; i < rounds && games.some((g) => g.fight.outcome === null); i++) for (const seat of [0, 1] as const) {
        const inputs = games[seat].advance(2, () => minds[seat](games[seat].fight, 0), () => {})
        if (!inputs.length) continue
        expect(umpire.hear(seat, JSON.stringify(inputs))).toBe(true)
        games[1 - seat].receive(inputs)
      }
    },
    async verdict() {
      await vi.waitFor(() => expect(calls).toHaveLength(1), 5000)
      const [ended, notices] = calls[0]
      return { ended, notices, results: notices.map((n) => (n === '!unrated' ? null : JSON.parse(n.replace('!rated ', '')) as Rated)) }
    },
    calls,
  }
}

test('a whole duel between two people is written down for both, once', async () => {
  const { ids: [a, b], begin, fight, verdict, games, umpire, calls, pair } = await meeting([1000, 1150])
  begin()
  fight()
  umpire.gone(0, true) // they hang up as soon as they have seen the end, also before the database has answered
  umpire.gone(1, true)
  const { ended, results } = await verdict()
  const outcome = outcomes[games[0].fight.outcome!], other = outcomes[games[1].fight.outcome!]
  expect(ended).toBe('done')
  expect(results).toEqual([
    { outcome, before: 1000, after: rated(1000, 1150, outcome, false) }, { outcome: other, before: 1150, after: rated(1150, 1000, other, false) },
  ])
  const rows = await duelsOf(a)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    player: a, foe: b, foe_name: '', bot: false, ended: 'done', outcome, before: 1000, after: results[0]!.after, foe_before: 1150, foe_after: results[1]!.after,
    level: pair[0].side.level, foe_level: 1, seconds: Math.round(games[0].fight.tick / 60),
  })
  expect(rows[0].runes + rows[0].foe_runes).toBeGreaterThan(5)
  expect([await standing(a), await standing(b)]).toEqual([
    { rating: results[0]!.after, duels: 1, wins: outcome === 'win' ? 1 : 0 }, { rating: results[1]!.after, duels: 1, wins: other === 'win' ? 1 : 0 },
  ])
  expect(await db.query('select player from active where player in ($1, $2)', [a, b])).toHaveLength(2)
  expect(calls).toHaveLength(1)
})

test('whoever leaves in the middle loses, also when both go at once', async () => {
  const { ids: [a, b], begin, fight, verdict, umpire } = await meeting()
  begin()
  fight(20)
  expect([umpire.gone(1, true), umpire.gone(0, true)]).toEqual([true, false])
  expect(await verdict()).toMatchObject({ ended: 'left', results: [{ outcome: 'win', before: 1000 }, { outcome: 'lose', before: 1000, after: 1000 }] })
  expect(await duelsOf(a)).toMatchObject([{ ended: 'left', outcome: 'win', player: a, foe: b }])
})

test('before the start anybody can go, and nothing is written down', async () => {
  for (const hungUp of [true, false]) {
    const { ids, verdict, umpire, pair } = await meeting()
    umpire.hear(0, handOf(pair[0].side))
    umpire.gone(0, hungUp)
    expect((await verdict()).results).toEqual([null, null])
    expect(await duelsOf(ids[0])).toEqual([])
  }
})

test('a broken line counts for nobody', async () => {
  const { ids, begin, fight, verdict, umpire } = await meeting([1500, 1500])
  begin()
  fight(20)
  umpire.gone(0, false)
  expect(await verdict()).toMatchObject({ ended: 'broken', results: [null, null] })
  expect(await duelsOf(ids[0])).toMatchObject([{ ended: 'broken', outcome: null, before: null, after: null, foe_after: null }])
  expect(await standing(ids[0])).toEqual({ rating: 1500, duels: 0, wins: 0 })
})

test('hands that lie, starts out of turn and moves nobody can make end it, and are not passed on', async () => {
  type Meeting = Awaited<ReturnType<typeof meeting>>
  const lies: ((m: Meeting) => boolean)[] = [
    ...[{ rating: 1400 }, { level: 30 }, { name: 'Vesper' }, { book: ['meteor'] }, { power: { health: 1, mana: 0, guard: 0, spells: {} } }, { power: null }]
      .map((lie) => ({ umpire, pair }: Meeting) => umpire.hear(1, handOf(pair[1].side, lie))),
    ({ umpire }) => umpire.hear(0, '{"start":4}'),
    ({ umpire, pair }) => { umpire.hear(0, handOf(pair[0].side)); umpire.hear(1, handOf(pair[1].side)); return umpire.hear(1, '{"start":4}') },
    ({ umpire, pair }) => { umpire.hear(0, handOf(pair[0].side)); umpire.hear(1, handOf(pair[1].side)); return umpire.hear(0, '{"start":99}') },
    ({ umpire }) => umpire.hear(0, '[0]'),
    ({ umpire }) => umpire.hear(0, 'null'),
    ({ umpire }) => umpire.hear(0, 'no JSON'),
    ({ umpire, begin }) => { begin(); return umpire.hear(0, '{"start":4}') },
    ({ umpire, begin }) => { begin(); return umpire.hear(0, JSON.stringify(Array(40).fill(0))) },
    ({ umpire, begin, fight }) => { begin(); fight(3); return umpire.hear(0, '[99]') && umpire.hear(1, '[99,99,99,99,99]') && umpire.hear(0, '[99,99,99,99,99]') },
  ]
  for (const [i, lie] of lies.entries()) {
    const m = await meeting()
    expect(lie(m), `${i}`).toBe(false)
    expect((await m.verdict()).ended, `${i}`).toBe('broken')
    expect(await standing(m.ids[0])).toMatchObject({ duels: 0 })
  }
})

test('when the database is gone at the end the duel counts for nobody', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { ids, begin, fight, verdict } = await meeting([1200, 1200])
  begin()
  down = true
  fight()
  const { ended, notices } = await verdict()
  down = false
  quiet.mockRestore()
  expect([ended, notices]).toEqual(['done', ['!unrated', '!unrated']])
  expect(await duelsOf(ids[0])).toEqual([])
})

// ---- the line, the room and the game's own half of it ----

test('a ticket is good once, and not for somebody banned since', async () => {
  const id = await player()
  const ticket = async () => (await call(id, 'POST', '/ranked/ticket', { build })).body.ticket as string
  const [good, late] = [await ticket(), await ticket()]
  expect(await ladder.redeem(good)).toMatchObject({ id, side: { rating: 1000, level: 1 } })
  expect(await ladder.redeem(good)).toBeNull()
  expect(await ladder.redeem('made-up')).toBeNull()
  await ban(id)
  expect(await ladder.redeem(late)).toBeNull()
})

const show = (side: Side, ready: boolean): Hand => ({ ...side, ready })
/** Two games that have found each other in the line. */
async function strangers() {
  const ids = [await player(1300, 200), await player(1310, 200)], over = new AbortController()
  const met = await Promise.all(ids.map((id) => findOpponent(async () => (await call(id, 'POST', '/ranked/ticket', { build })).body.ticket, over.signal)))
  expect(met[0]!.code).toBe(met[1]!.code)
  const sides = await Promise.all(ids.map(async (id) => (await contender(id)).side))
  const lines = met.map((m, i) => callFriend(m!.code, show(sides[i], false), 'Your opponent', m!.key))
  await vi.waitFor(() => expect(lines.every((l) => l.theirs)).toBe(true), 5000)
  lines.forEach((l, i) => l.show(show(sides[i], true)))
  await vi.waitFor(() => expect(lines.every((l) => l.duel)).toBe(true), 5000)
  return { ids, lines }
}

test('two games over a real line, and the server’s outcome is the one that both have seen', async () => {
  const { ids, lines } = await strangers()
  const minds = lines.map((_, i) => createRival(EVEN, 21 + i))
  await vi.waitFor(() => {
    lines.forEach((l, i) => { if (l.duel!.fight.outcome === null) l.advance(6, () => minds[i](l.duel!.fight, 0) as Input, () => {}) })
    expect(lines.every((l) => l.duel!.fight.outcome !== null)).toBe(true)
  }, { timeout: 25_000, interval: 8 })
  const results = await Promise.all(lines.map(async (l) => { const r = await l.rated; l.hangUp(); return r })) // each as soon as it knows
  expect(results.map((r) => r?.outcome)).toEqual(lines.map((l) => outcomes[l.duel!.fight.outcome!]))
  expect(await Promise.all(ids.map(async (id) => (await standing(id)).rating))).toEqual(results.map((r) => r!.after))
  expect(await duelsOf(ids[0])).toHaveLength(1)
}, 40_000)

test('one hangs up in the middle: the other hears of the win before the line is over', async () => {
  const { ids, lines: [stays, goes] } = await strangers()
  await vi.waitFor(() => {
    for (const l of [stays, goes]) l.advance(3, () => IDLE, () => {})
    expect(stays.duel!.fight.tick).toBeGreaterThan(70)
  }, { timeout: 5000, interval: 10 })
  goes.hangUp()
  expect(await goes.rated).toBeNull()
  expect(await stays.rated).toEqual({ outcome: 'win', before: 1300, after: rated(1300, 1310, 'win', false) })
  await vi.waitFor(() => expect(stays.over.reason).toBe('Your opponent has left.'), 5000)
  expect(stays.left).toBe(true)
  expect((await standing(ids[1])).rating).toBe(rated(1310, 1300, 'lose', false))
}, 30_000)

test('one breaks it off: no rating for either', async () => {
  const { ids, lines: [a, b] } = await strangers()
  a.advance(3, () => IDLE, () => {})
  b.hangUp(true)
  expect(await a.rated).toBeNull()
  await vi.waitFor(() => expect(a.over.aborted).toBe(true), 5000)
  expect(a.left).toBe(false)
  expect((await duelsOf(ids[0])).map((d) => d.ended)).toEqual(['broken'])
}, 30_000)

// ---- the leaderboard ----

test('the best hundred, without the banned and those who never fought, and the asking player wherever they are', async () => {
  await db.query('delete from players')
  const first = await player(3000, 500), barred = await player(4000), newcomer = await player(3500)
  await db.query(`insert into players (name, progress, rating, duels, wins) select 'Crowd', '{"xp":0}', 2000 - n, 3, 1 from generate_series(1, 120) n`)
  const last = await player(1100), was = await player(1090)
  await db.query('update players set duels = 5, wins = 2 where id in ($1, $2, $3, $4)', [first, barred, last, was])
  await ban(barred)
  await ban(was, -1) // over since yesterday
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 21_000 }) // whatever was read before is old by now
  try {
    const { body: { top, me, players } } = await call<Board>(null, 'GET', '/leaderboard')
    expect([top.length, me, players]).toEqual([100, null, 123])
    expect(top[0]).toEqual({ place: 1, name: expect.any(String), rating: 3000, level: 8, wins: 2, duels: 5, you: false })
    expect(top.map((r) => r.place)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
    expect(JSON.stringify(top)).not.toContain('"id"')

    const mine = (await call<Board>(first, 'GET', '/leaderboard')).body
    expect([mine.me, mine.top.filter((r) => r.you)]).toEqual([{ ...top[0], you: true }, [{ ...top[0], you: true }]])
    expect((await call<Board>(last, 'GET', '/leaderboard')).body.me).toMatchObject({ place: 122, rating: 1100, you: true })
    expect((await call<Board>(was, 'GET', '/leaderboard')).body.me).toMatchObject({ place: 123 })
    for (const nobody of [barred, newcomer]) expect((await call<Board>(nobody, 'GET', '/leaderboard')).body.me).toBeNull()

    await db.query('update players set rating = 5000 where id = $1', [last])
    expect((await call<Board>(null, 'GET', '/leaderboard')).body.top[0].rating).toBe(3000) // kept for a while
    vi.setSystemTime(Date.now() + 21_000)
    expect((await call<Board>(null, 'GET', '/leaderboard')).body.top[0].rating).toBe(5000)
  } finally {
    vi.useRealTimers()
  }
})
