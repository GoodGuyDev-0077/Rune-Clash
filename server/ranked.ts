// Ranked duels and the leaderboard. The server runs every duel again from its moves, so nobody can just say that they won.
import { randomBytes, randomInt } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { botDuel } from '../src/bot.ts'
import { cleanProgress, VERSION } from '../src/progress.ts'
import type { Side as Seat } from '../src/rules/fight.ts'
import { levelOf, powerOf } from '../src/rules/growth.ts'
import { MAX_DELAY } from '../src/rules/lockstep.ts'
import { MAX_RATING, rated, START_RATING } from '../src/rules/rank.ts'
import { createReferee, replayBot, type Replay } from '../src/rules/replay.ts'
import { RATE } from '../src/rules/spells.ts'
import type { Board, BoardRow, BotDuel, Me, Outcome, Rated, Side, Ticket } from '../src/wire.ts'
import type { Accounts } from './accounts.ts'
import { rulesHash } from './build.ts'
import type { Db, Query } from './db.ts'
import { limiter, Refusal, type Routes } from './http.ts'

/** Somebody in the ranked line, as the database knows them. */
export type Contender = { id: number; side: Side }
/** broken: it doesn't count. */
export type Ended = 'done' | 'left' | 'broken'

/** Watches what the two players of a ranked room say to each other. */
export interface Umpire {
  /** Before a message is passed on. false: it must not be. */
  hear(seat: Seat, text: string): boolean
  /** A line closed. hungUp: the player closed it. false: this changes nothing, because the duel was already over. */
  gone(seat: Seat, hungUp: boolean): boolean
}

export interface Ranked {
  routes: Routes
  /** Whoever holds this ticket, which is good only once. null: nobody, or they may not play. */
  redeem(ticket: string): Promise<Contender | null>
  /** over: called once, when everything is written down, with what to tell each of them. */
  umpire(players: [Contender, Contender], over: (ended: Ended, notices: [string, string]) => void): Umpire
}

/** Seconds that a ticket is good for. */
const TICKET = 60
/** Seconds for which everybody sees the same leaderboard. */
const BOARD = 20
const TOP = 100
/** Seconds that a duel with a bot may have been faster than its ticks: clocks differ. */
const HASTE = 2

const BUILD = rulesHash()

const LISTED = '(duels > 0 and (banned_until is null or banned_until <= now()))'
const FLIP: Record<Outcome, Outcome> = { win: 'lose', lose: 'win', draw: 'draw' }
const UNRATED = '!unrated'

const outcomeOf = ({ outcome }: Replay): Outcome | null => (outcome === null || outcome === 'draw' ? outcome : outcome === 0 ? 'win' : 'lose')

/** What a mage brings to a ranked duel. */
function sideOf({ name, rating, progress }: Pick<Me, 'name' | 'rating' | 'progress'>): Side {
  const clean = cleanProgress({ ...progress, version: VERSION })
  return { name, level: levelOf(clean.xp), rating, book: clean.equipped, power: powerOf(clean) }
}

/** What a replay adds to a row of duels. */
const counted = ({ ticks, sides: [a, b] }: Replay) => ({
  seconds: Math.round(ticks / RATE), health: a.health, casts: JSON.stringify(a.casts), foe_casts: JSON.stringify(b.casts),
  runes: a.runes, foe_runes: b.runes, perfects: a.perfects, foe_perfects: b.perfects, parries: a.parries, foe_parries: b.parries,
})
/** The columns are named in this file, never by a request. */
const insert = (query: Query, row: Record<string, unknown>) =>
  query<{ id: number }>(`insert into duels (${Object.keys(row)}) values (${Object.keys(row).map((_, i) => `$${i + 1}`)}) returning id`, Object.values(row))
const update = (query: Query, id: number, row: Record<string, unknown>) =>
  query(`update duels set ${Object.keys(row).map((key, i) => `${key} = $${i + 2}`)} where id = $1`, [id, ...Object.values(row)])

async function reward(query: Query, id: number, before: number, after: number, outcome: Outcome): Promise<Rated> {
  await query('update players set rating = $2, duels = duels + 1, wins = wins + $3 where id = $1', [id, after, outcome === 'win' ? 1 : 0])
  return { outcome, before, after }
}

export function ranked(db: Db, people: Accounts): Ranked {
  const tickets = new Map<string, { player: number; until: number }>()
  // By player. A game that looks for an opponent asks again every second or so when its line breaks.
  const ticketsFor = limiter(60, 60), botsFor = limiter(10, 60), movesFor = limiter(20, 60)

  /** Refuses whoever is banned, and games that play by other rules. */
  function admit(me: Me, build: unknown): void {
    if (me.ban) throw new Refusal('banned', 'You are banned from ranked duels.', { ban: me.ban })
    if (build !== BUILD) throw new Refusal('invalid', 'There is a newer version of the game. Reload the page to play ranked.')
  }

  // ---- bots ----

  /** Locks the player, whose duels with bots that they walked away from are lost by now. all: also the one that may still go on. */
  async function lapse(query: Query, id: number, all = false): Promise<{ rating: number; site: string }> {
    const [player] = await query<{ rating: number; site: string }>('select rating, site from players where id = $1 for update', [id])
    if (!player) throw new Refusal('missing', 'There is no such player.')
    const left = await query<{ id: number; terms: BotDuel }>(
      `select id, terms from duels where player = $1 and ended = 'open' and bot and ($2::boolean or at < now() - interval '1 hour') order by id`, [id, all])
    for (const duel of left) player.rating = (await settleBot(query, id, player.rating, duel, 'left', 'lose')).after
    return player
  }

  /** The duel counts from the rating it began with. Whatever else the player has won or lost since then stays. */
  async function settleBot(query: Query, player: number, rating: number, duel: { id: number; terms: BotDuel }, ended: Ended, outcome: Outcome, replay?: Replay): Promise<Rated> {
    const { me, bot } = duel.terms
    const change = rated(me.rating, bot.rating, outcome, true) - me.rating
    const after = Math.min(MAX_RATING, Math.max(START_RATING, rating + change))
    await update(query, duel.id, { ended, outcome, before: rating, after, terms: null, ...(replay && counted(replay)) })
    return reward(query, player, rating, after, outcome)
  }

  // ---- people ----

  /** Writes a duel between two people down. outcome: for the first of them. null: it doesn't count. */
  async function settle(players: [Contender, Contender], ended: Ended, outcome: Outcome | null, replay: Replay, began: number): Promise<[Rated, Rated] | null> {
    const [a, b] = players
    const result = await db.together(async (query): Promise<[Rated, Rated] | null> => {
      const rows = await query<{ id: number; rating: number; site: string }>('select id, rating, site from players where id in ($1, $2) order by id for update', [a.id, b.id])
      const [mine, theirs] = players.map((p) => rows.find((row) => row.id === p.id))
      if (!mine || !theirs) return null // one of them has deleted their account
      const [after, foe_after] = outcome ? [rated(mine.rating, theirs.rating, outcome, false), rated(theirs.rating, mine.rating, FLIP[outcome], false)] : [null, null]
      await insert(query, {
        mode: 'ranked', site: mine.site, at: new Date(began), ended, outcome, player: a.id, foe: b.id,
        before: outcome && mine.rating, after, foe_before: outcome && theirs.rating, foe_after,
        level: a.side.level, foe_level: b.side.level, book: a.side.book, foe_book: b.side.book, ...counted(replay),
      })
      if (!outcome) return null
      return [await reward(query, a.id, mine.rating, after!, outcome), await reward(query, b.id, theirs.rating, foe_after!, FLIP[outcome])]
    })
    for (const { id } of players) await noted(id)
    return result
  }

  /** After the duel is written down, and on its own: accounts.ts has a line of its own to the database. */
  const noted = (id: number) => people.played(id).catch((error: Error) => console.error('played:', error.message))

  function umpire(players: [Contender, Contender], over: (ended: Ended, notices: [string, string]) => void): Umpire {
    const ready = [false, false]
    let duel: ReturnType<typeof createReferee> | null = null
    let began = Date.now()
    let ended: Ended | null = null

    /** record: whether there is anything to write down. */
    function decide(how: Ended, outcome: Outcome | null, record: boolean): void {
      ended = how
      const replay = duel?.replay() ?? { outcome: null, ticks: 0, sides: [NOTHING, NOTHING] }
      void (record ? settle(players, how, outcome, replay, began) : Promise.resolve(null))
        .catch((error: Error) => console.error('ranked:', error.message))
        .then((result) => over(how, result ? [`!rated ${JSON.stringify(result[0])}`, `!rated ${JSON.stringify(result[1])}`] : [UNRATED, UNRATED]))
    }

    /** Understands a message in the order in which heard() in src/friend.ts does. Throws when it can't be true. */
    function read(seat: Seat, message: any): void {
      if (Array.isArray(message)) {
        if (!duel) throw new Error('No duel yet')
        duel.receive(seat, message)
        if (duel.outcome !== null) decide('done', outcomeOf(duel.replay()), true)
      } else if ('ping' in message || 'pong' in message || 'build' in message) return
      else if ('book' in message) {
        const { name, level, rating, book, power } = message
        if (!isDeepStrictEqual({ name, level, rating, book, power }, players[seat].side)) throw new Error('Not their hand')
        ready[seat] = message.ready === true
      } else if ('start' in message) {
        const delay = message.start
        if (seat !== 0 || duel || !ready[0] || !ready[1] || !Number.isInteger(delay) || delay < 1 || delay > MAX_DELAY) throw new Error('Not a start')
        const [a, b] = players.map((p) => p.side)
        duel = createReferee([a.book, b.book], delay, [a.power, b.power])
        began = Date.now()
      }
    }

    return {
      hear(seat, text) {
        if (ended) return ended === 'done' // the other one may still need the last inputs
        try {
          read(seat, JSON.parse(text))
          return true
        } catch {
          decide('broken', null, true)
          return false
        }
      },
      gone(seat, hungUp) {
        if (ended) return false
        if (hungUp && duel) decide('left', seat === 0 ? 'lose' : 'win', true)
        else decide(hungUp ? 'left' : 'broken', null, duel !== null)
        return true
      },
    }
  }

  // ---- the leaderboard ----

  type Listed = { id: number; name: string; rating: number; wins: number; duels: number; xp: unknown }
  const COLUMNS = `id, name, rating, wins, duels, progress->'xp' as xp`
  const line = ({ name, rating, wins, duels, xp }: Listed, place: number, you: boolean): BoardRow =>
    ({ place, name, rating, level: levelOf(Number(xp) || 0), wins, duels, you })

  let board: { until: number; read: Promise<{ rows: Listed[]; players: number }> } | null = null
  function best() {
    if (board && board.until > Date.now()) return board.read
    const read = (async () => {
      const rows = await db.query<Listed>(`select ${COLUMNS} from players where ${LISTED} order by rating desc, id limit ${TOP}`)
      const [{ players }] = await db.query<{ players: number }>(`select count(*) as players from players where ${LISTED}`)
      return { rows, players }
    })()
    const mine = board = { until: Date.now() + BOARD * 1000, read }
    read.catch(() => { if (board === mine) board = null })
    return read
  }

  /** The place of somebody who isn't among the best. */
  async function own(id: number): Promise<BoardRow | null> {
    const [me] = await db.query<Listed>(`select ${COLUMNS} from players where id = $1 and ${LISTED}`, [id])
    if (!me) return null
    const [{ ahead }] = await db.query<{ ahead: number }>(`select count(*) as ahead from players where ${LISTED} and (rating > $1 or (rating = $1 and id < $2))`, [me.rating, id])
    return line(me, ahead + 1, true)
  }

  return {
    umpire,
    async redeem(ticket) {
      const found = tickets.get(ticket)
      tickets.delete(ticket)
      if (!found || found.until < Date.now()) return null
      const me = await people.me(found.player) // again: they may have been banned a moment ago
      return me.ban ? null : { id: me.id, side: sideOf(me) }
    },
    routes: {
      'GET /api/leaderboard': async ({ token }): Promise<Board> => {
        // An old token is no reason to hide the board.
        const id = token && await people.who(token).catch((error) => { if (error instanceof Refusal && error.code === 'signedOut') return null; throw error })
        const { rows, players } = await best()
        const top = rows.map((row, i) => line(row, i + 1, row.id === id))
        return { top, me: top.find((row) => row.you) ?? (id ? await own(id) : null), players }
      },

      'POST /api/ranked/ticket': async ({ token, body }): Promise<Ticket> => {
        const id = await people.who(token)
        ticketsFor(String(id))
        await db.together((query) => lapse(query, id))
        admit(await people.me(id), body.build)
        const now = Date.now()
        for (const [old, { until }] of tickets) if (until < now) tickets.delete(old)
        const ticket = randomBytes(16).toString('base64url')
        tickets.set(ticket, { player: id, until: now + TICKET * 1000 })
        return { ticket }
      },

      'POST /api/ranked/bot': async ({ token, body }): Promise<BotDuel> => {
        const id = await people.who(token)
        botsFor(String(id))
        const player = await people.me(id)
        admit(player, body.build)
        return db.together(async (query) => {
          const { rating, site } = await lapse(query, id, true)
          const terms = botDuel(sideOf({ ...player, rating }), randomInt), { me, bot } = terms
          const [duel] = await insert(query, {
            mode: 'ranked', site, player: id, foe_name: bot.name, bot: true, terms: JSON.stringify(terms),
            before: rating, foe_before: bot.rating, level: me.level, foe_level: bot.level, book: me.book, foe_book: bot.book,
          })
          return { id: duel.id, ...terms }
        })
      },

      'POST /api/ranked/bot/:id': async ({ token, body, params }): Promise<Rated> => {
        const id = await people.who(token)
        movesFor(String(id))
        await db.together((query) => lapse(query, id))
        const find = async (query: Query, lock = '') => {
          const [open] = /^\d{1,15}$/.test(params.id) ? await query<{ id: number; terms: BotDuel; age: number }>(
            `select id, terms, extract(epoch from now() - at) as age from duels where id = $1 and player = $2 and ended = 'open' and bot ${lock}`, [Number(params.id), id]) : []
          if (!open) throw new Refusal('missing', 'This duel is already over.')
          return open
        }
        const { terms, age } = await find(db.query)
        const gaveUp = Array.isArray(body.moves) && !body.moves.length
        const replay = gaveUp ? null : replayBot(terms, body.moves)
        if (!replay && !gaveUp) throw new Refusal('invalid', 'These moves don’t end a duel.')
        if (replay && replay.ticks / RATE > age + HASTE) throw new Refusal('invalid', 'Nobody duels that fast.')
        const result = await db.together(async (query) => {
          const { rating } = await lapse(query, id)
          const duel = await find(query, 'for update')
          return replay ? settleBot(query, id, rating, duel, 'done', outcomeOf(replay)!, replay) : settleBot(query, id, rating, duel, 'left', 'lose')
        })
        await noted(id)
        return result
      },
    },
  }
}

const NOTHING = { health: 0, runes: 0, perfects: 0, parries: 0, casts: {} }
