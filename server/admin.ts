// What the admin page shows and does. The requests are described in src/wire.ts.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { levelOf } from '../src/rules/growth.ts'
import { BATTLES } from '../src/rules/ladder.ts'
import { MAX_RATING, START_RATING } from '../src/rules/rank.ts'
import { SPELLS } from '../src/rules/spells.ts'
import type { BattleRow, DuelRow, LogRow, Outcome, Overview, PlayerDetail, PlayerRow, Show, Sort, SpellRow } from '../src/wire.ts'
import type { Accounts } from './accounts.ts'
import type { Db, Query } from './db.ts'
import { limiter, Refusal, type Ask, type Routes } from './http.ts'

const PAGE = 50
const HOURS = 12
const MAX_INK = 1_000_000

const SHOWN: Record<Show, string> = {
  all: 'true',
  named: '(login is not null or portal_id is not null)',
  guests: '(login is null and portal_id is null)',
  banned: 'banned_until > now()',
  imported: 'imported is not null',
}
const SORTED: Record<Sort, string> = {
  seen: 'seen desc', new: 'joined desc', rating: 'rating desc', duels: 'duels desc', name: 'lower(name)',
  level: `coalesce((progress->>'xp')::numeric, 0) desc`, // the level follows from it
}
const PLAYER = `id, name, login, portal_id, site, rating, imported, duels, wins, banned_until, ban_reason, joined, seen,
  coalesce((progress->>'xp')::numeric, 0) as xp, coalesce((progress->>'won')::int, 0) as won`

/** A deleted player's name is gone from the log, and from a duel with a bot that was still open. Call it before their row goes. */
export async function forget(query: Query, id: number): Promise<void> {
  await query(`update admin_log set player_name = '', detail = '' where player = $1`, [id])
  await query('update duels set terms = null where player = $1 and terms is not null', [id])
}

/** A whole number from a path or a query, kept between the two. Anything else: the fallback. */
const number = (text: string | null, fallback: number, least: number, most: number) =>
  text !== null && /^\d{1,9}$/.test(text) ? Math.min(most, Math.max(least, Number(text))) : fallback
/** A whole number from a body. Here nothing is bent into shape: it fits, or it is refused. */
function whole(x: unknown, least: number, most: number, message: string): number {
  if (!Number.isInteger(x) || (x as number) < least || (x as number) > most) throw new Refusal('invalid', message)
  return x as number
}
const oneOf = <T extends string>(x: string | null, list: readonly T[]): T | null => (list.includes(x as T) ? (x as T) : null)
const missing = () => new Refusal('missing', 'There is no such player.')
function playerId(text: string): number {
  if (!/^\d{1,15}$/.test(text)) throw missing()
  return Number(text)
}

/** The first of the last so many days, today included, in UTC. */
const since = (days: number) => new Date(Math.floor(Date.now() / 86_400_000 - days + 1) * 86_400_000).toISOString()

const banOf = (p: any) => !p.banned_until || p.banned_until <= new Date() ? null
  : { until: p.banned_until.getUTCFullYear() >= 9999 ? null : p.banned_until.toISOString(), reason: p.ban_reason }

const rowOf = (p: any): PlayerRow => ({
  id: p.id, name: p.name, guest: p.login === null && p.portal_id === null, site: p.site, level: levelOf(Number(p.xp)),
  rating: p.rating, imported: p.imported, duels: p.duels, wins: p.wins, won: p.won,
  joined: p.joined.toISOString(), seen: p.seen.toISOString(), ban: banOf(p),
})

const logOf = (l: any): LogRow => ({
  id: l.id, at: l.at.toISOString(), action: l.action, detail: l.detail,
  player: l.player === null ? null : l.player_name ? { id: l.player, name: l.player_name } : { id: null, name: `Deleted player #${l.player}` },
})

const OTHER: Record<Outcome, Outcome> = { win: 'lose', lose: 'win', draw: 'draw' }
const GONE = { id: null, name: 'Deleted player' }

/** d: a duel with the names of its two players. viewer: the one whose side it is seen from. */
function duelOf(d: any, viewer: number | null): DuelRow {
  const flipped = viewer !== null && d.player !== viewer
  const player = d.name === null ? GONE : { id: d.player, name: d.name }
  // A bot and a rival of the story have a name of their own. A person has theirs only as long as they are here.
  const foe = d.foe_of !== null ? { id: d.foe, name: d.foe_of }
    : d.bot || d.mode === 'story' ? { id: null, name: d.foe_name }
    : d.mode === 'friend' ? { id: null, name: d.foe_name || 'A friend' }
    : GONE
  const before = flipped ? d.foe_before : d.before
  const after = flipped ? d.foe_after : d.after
  return {
    id: d.id, mode: d.mode, at: d.at.toISOString(), seconds: d.seconds, ended: d.ended,
    player: flipped ? foe : player, foe: flipped ? player : foe,
    bot: d.bot, battle: d.battle, hard: d.hard,
    outcome: flipped && d.outcome ? OTHER[d.outcome as Outcome] : d.outcome,
    rating: before === null || after === null ? null : { before, after },
  }
}

/** key: the admin's password. Without one the page stays closed. online: what the relay is doing right now. */
export function admin(db: Db, people: Accounts, { key, online }: { key?: string; online: () => { rooms: number; waiting: number } }): Routes {
  // "admin" is the key of `npm run dev`, and only good on a computer that is neither in production nor on the host.
  const usable = key && (key.length >= 12 || (key === 'admin' && process.env.NODE_ENV !== 'production' && !process.env.RENDER)) ? key : null
  // Only by address: a limit for everybody together would let strangers lock the owner out.
  const byAddress = limiter(5, 15 * 60)
  const secret = (): string => {
    if (usable) return usable
    throw new Refusal('off', 'The admin page is closed. Set ADMIN_KEY on the host, 12 characters or more.')
  }
  const digest = (text: string) => createHash('sha256').update(text).digest()
  const signature = (expiry: string) => createHmac('sha256', secret()).update(expiry).digest()
  function check(token: string | null): void {
    secret()
    const [, expiry, mac] = /^(\d{1,15})\.([0-9a-f]{64})$/.exec(token ?? '') ?? []
    if (!mac || !timingSafeEqual(Buffer.from(mac, 'hex'), signature(expiry)) || Number(expiry) <= Date.now()) {
      throw new Refusal('signedOut', 'Sign in again.')
    }
  }

  async function duels(player: number | null, mode: string | null, outcome: Outcome | null, page: number, size = PAGE) {
    const values: unknown[] = []
    const where = ['true']
    const value = (x: unknown) => `$${values.push(x)}`
    if (mode) where.push(`d.mode = ${value(mode)}`)
    if (player !== null) {
      const p = value(player)
      where.push(`(d.player = ${p} or d.foe = ${p})`)
      // The outcome on file is that of d.player. As their foe it is the other way round.
      if (outcome) where.push(`d.outcome = case when d.player = ${p} then ${value(outcome)}::text else ${value(OTHER[outcome])}::text end`)
    } else if (outcome) where.push(`d.outcome = ${value(outcome)}`)
    const filter = where.join(' and ')
    const [[{ total }], rows] = await Promise.all([
      db.query(`select count(*) as total from duels d where ${filter}`, values),
      db.query(`select d.id, d.mode, d.at, d.seconds, d.ended, d.player, d.foe, d.foe_name, d.bot, d.battle, d.hard, d.outcome,
          d.before, d.after, d.foe_before, d.foe_after, p.name, f.name as foe_of
        from duels d left join players p on p.id = d.player left join players f on f.id = d.foe
        where ${filter} order by d.at desc, d.id desc limit ${size} offset ${page * size}`, values),
    ])
    return { total: total as number, rows: rows.map((d) => duelOf(d, player)) }
  }

  async function detail(id: number): Promise<PlayerDetail> {
    const [p] = await db.query(`select ${PLAYER}, progress from players where id = $1`, [id])
    if (!p) throw missing()
    const [ratings, [ranked], latest, log] = await Promise.all([
      db.query(`(select at, id, after as rating from duels where player = $1 and after is not null order by at desc, id desc limit 200)
        union all (select at, id, foe_after from duels where foe = $1 and foe_after is not null order by at desc, id desc limit 200)
        order by at desc, id desc limit 200`, [id]),
      db.query(`select count(*) as duels, count(*) filter (where won) as wins, count(*) filter (where gave) as left,
          coalesce(sum(perfects), 0) as perfects, coalesce(sum(runes), 0) as runes, coalesce(sum(parries), 0) as parries
        from (
          select outcome = 'win' as won, ended = 'left' and outcome = 'lose' as gave, perfects, runes, parries
            from duels where player = $1 and mode = 'ranked' and ended in ('done', 'left')
          union all
          select outcome = 'lose', ended = 'left' and outcome = 'win', foe_perfects, foe_runes, foe_parries
            from duels where foe = $1 and mode = 'ranked' and ended in ('done', 'left')
        ) as sides`, [id]),
      duels(id, null, null, 0, 20),
      db.query('select * from admin_log where player = $1 order by id desc limit 200', [id]),
    ])
    const share = (n: number, of: number) => (of ? n / of : 0)
    return {
      ...rowOf(p),
      progress: { ...p.progress, name: p.name, rating: p.rating },
      ratings: ratings.reverse().map((r) => ({ at: r.at.toISOString(), rating: r.rating })),
      ranked: {
        duels: ranked.duels, wins: share(ranked.wins, ranked.duels), perfects: share(ranked.perfects, ranked.runes),
        parries: share(ranked.parries, ranked.duels), left: ranked.left,
      },
      duels20: latest.rows,
      log: log.map(logOf),
    }
  }

  const note = (query: Query, action: string, id: number, name: string, text: string) =>
    query('insert into admin_log (action, player, player_name, detail) values ($1, $2, $3, $4)', [action, id, name, text])

  /** The change and its line in the log, both or neither. work returns that line's detail. */
  async function change(id: number, action: string, work: (query: Query, player: any) => Promise<string>): Promise<PlayerDetail> {
    await db.together(async (query) => {
      const [p] = await query(`select name, rating, coalesce((progress->>'ink')::numeric, 0) as ink from players where id = $1 for update`, [id])
      if (!p) throw missing()
      await note(query, action, id, p.name, await work(query, p))
    })
    return detail(id)
  }

  async function overview(days: number): Promise<Overview> {
    const today = since(1).slice(0, 10)
    const from = since(days)
    const [[players], rows, [back]] = await Promise.all([
      db.query(`select count(*) as total, count(*) filter (where ${SHOWN.named}) as named, count(*) filter (where ${SHOWN.banned}) as banned from players`),
      db.query(`with span as (select $1::date - i as day from generate_series(0, $2::int - 1) as i),
          j as (select (joined at time zone 'utc')::date as day, count(*) as joined from players where joined >= $3::timestamptz group by 1),
          a as (select day, count(*) as active from active where day >= $4::date group by 1),
          d as (select (at at time zone 'utc')::date as day, sum(seconds) as seconds,
              count(*) filter (where mode = 'story') as story, count(*) filter (where mode = 'ranked') as ranked,
              count(*) filter (where mode = 'friend') as friend,
              count(*) filter (where mode = 'ranked' and bot and ended <> 'broken') as bots,
              count(*) filter (where mode = 'ranked' and not bot and ended <> 'broken') as people,
              count(*) filter (where mode = 'ranked' and ended = 'broken') as broken
            from duels where at >= $3::timestamptz group by 1)
        select span.day, joined, active, story, ranked, friend, seconds, bots, people, broken
          from span left join j using (day) left join a using (day) left join d using (day) order by span.day`,
        [today, days, from, from.slice(0, 10)]),
      db.query(`with p as (select id, (joined at time zone 'utc')::date as day from players),
          r as (select a.player, bool_or(a.day - p.day = 1) as b1, bool_or(a.day - p.day = 7) as b7, bool_or(a.day - p.day = 30) as b30
            from active a join p on p.id = a.player where a.day - p.day in (1, 7, 30) group by a.player)
        select count(*) filter (where p.day <= $1::date - 1) as n1, count(*) filter (where p.day <= $1::date - 1 and r.b1) as b1,
            count(*) filter (where p.day <= $1::date - 7) as n7, count(*) filter (where p.day <= $1::date - 7 and r.b7) as b7,
            count(*) filter (where p.day <= $1::date - 30) as n30, count(*) filter (where p.day <= $1::date - 30 and r.b30) as b30
          from p left join r on r.player = p.id`, [today]),
    ])
    const share = (n: number, of: number) => (of ? n / of : null)
    const total = (column: string) => rows.reduce((sum, r) => sum + (r[column] ?? 0), 0)
    return {
      now: online(),
      players,
      days: rows.map((r) => ({
        day: r.day, joined: r.joined ?? 0, active: r.active ?? 0, story: r.story ?? 0, ranked: r.ranked ?? 0, friend: r.friend ?? 0,
        minutes: Math.round((r.seconds ?? 0) / 60),
      })),
      back: { day1: share(back.b1, back.n1), day7: share(back.b7, back.n7), day30: share(back.b30, back.n30) },
      ranked: { bots: total('bots'), people: total('people'), broken: total('broken') },
    }
  }

  async function players(query: URLSearchParams) {
    // Postgres takes no zero byte.
    const q = (query.get('q') ?? '').replaceAll('\0', '').trim().slice(0, 100)
    const byId = /^#(\d{1,15})$/.exec(q)?.[1]
    const show = oneOf(query.get('show'), Object.keys(SHOWN) as Show[]) ?? 'all'
    const sort = oneOf(query.get('sort'), Object.keys(SORTED) as Sort[]) ?? 'seen'
    const values: unknown[] = []
    let where = SHOWN[show]
    if (q) {
      values.push(byId ?? `%${q.replace(/[\\%_]/g, '\\$&')}%`)
      where += byId ? ' and id = $1' : ' and (name ilike $1 or login ilike $1)'
    }
    const [[{ total }], rows] = await Promise.all([
      db.query(`select count(*) as total from players where ${where}`, values),
      db.query(`select ${PLAYER} from players where ${where} order by ${SORTED[sort]}, id
        limit ${PAGE} offset ${number(query.get('page'), 0, 0, 1e7) * PAGE}`, values),
    ])
    return { total: total as number, rows: rows.map(rowOf) }
  }

  async function battles(): Promise<BattleRow[]> {
    const [progress, fought] = await Promise.all([
      db.query(`select coalesce((progress->>'won')::int, 0) as won, count(*) as n from players group by 1`),
      db.query(`select battle, count(*) as tries, count(*) filter (where outcome = 'win') as wins,
          count(*) filter (where ended = 'left') as left, avg(seconds) as seconds
        from duels where mode = 'story' and not hard group by battle`),
    ])
    const by = new Map(fought.map((f) => [f.battle, f]))
    const behind = (least: number) => progress.reduce((sum, p) => sum + (p.won >= least ? p.n : 0), 0)
    return BATTLES.map((b, i) => ({
      battle: b.id, name: [...new Set(b.foes.map((f) => f.name))].join(' and '), chapter: b.chapter,
      reached: behind(i), won: behind(i + 1),
      tries: by.get(b.id)?.tries ?? 0, wins: by.get(b.id)?.wins ?? 0, left: by.get(b.id)?.left ?? 0,
      seconds: Math.round(by.get(b.id)?.seconds ?? 0),
    }))
  }

  async function spells(days: number): Promise<SpellRow[]> {
    // The books of people only: a bot's are the server's own choice.
    const sides = `with sides as (
        select book, casts, outcome = 'win' as won from duels where mode = 'ranked' and ended = 'done' and at >= $1::timestamptz
        union all
        select foe_book, foe_casts, outcome = 'lose' from duels where mode = 'ranked' and ended = 'done' and not bot and at >= $1::timestamptz
      )`
    const from = [since(days)]
    const [books, casts] = await Promise.all([
      db.query(`${sides} select spell, count(*) as duels, count(*) filter (where won) as wins from sides, unnest(book) as spell group by spell`, from),
      db.query(`${sides} select c.key as spell, sum(c.value::numeric) as casts from sides, jsonb_each_text(casts) as c group by c.key`, from),
    ])
    const inBooks = new Map(books.map((b) => [b.spell, b]))
    const cast = new Map(casts.map((c) => [c.spell, c.casts]))
    return SPELLS.map((s) => ({ spell: s.id, name: s.name, duels: inBooks.get(s.id)?.duels ?? 0, wins: inBooks.get(s.id)?.wins ?? 0, casts: cast.get(s.id) ?? 0 }))
  }

  const guarded: Routes = {
    'GET /api/admin/overview': ({ query }) => overview(number(query.get('days'), 30, 1, 365)),
    'GET /api/admin/players': ({ query }) => players(query),
    'GET /api/admin/players/:id': ({ params }) => detail(playerId(params.id)),
    'POST /api/admin/players/:id/ban': ({ params, body }) => {
      const days = body.days === null ? null : whole(body.days, 1, 3650, 'Give 1 to 3650 days, or ban for good.')
      const reason = typeof body.reason === 'string' ? body.reason.replaceAll('\0', '').trim() : ''
      if (!reason || reason.length > 200) throw new Refusal('invalid', 'Give a reason, 200 characters at most.')
      const id = playerId(params.id)
      return change(id, 'ban', async (query) => {
        // make_interval gives null for null, and coalesce then picks "for good".
        await query(`update players set banned_until = coalesce(now() + make_interval(days => $2), '9999-12-31T00:00:00Z'), ban_reason = $3 where id = $1`, [id, days, reason])
        return `${days === null ? 'for good' : `${days} ${days === 1 ? 'day' : 'days'}`}: ${reason}`
      })
    },
    'POST /api/admin/players/:id/unban': ({ params }) => {
      const id = playerId(params.id)
      return change(id, 'unban', async (query) => {
        await query(`update players set banned_until = null, ban_reason = '' where id = $1`, [id])
        return 'ban lifted'
      })
    },
    'POST /api/admin/players/:id/name': async ({ params, body }) => {
      const id = playerId(params.id)
      // Before the transaction: it asks the database itself.
      const name = await people.freeName(body.name, id)
      try {
        return await change(id, 'name', async (query, p) => {
          await query('update players set name = $2, notice = $3 where id = $1', [id, name, `An admin changed your name to ${name}.`])
          return `${p.name} → ${name}`
        })
      } catch (error) {
        // Somebody took it in between.
        if ((error as { code?: string }).code === '23505') throw new Refusal('taken', 'Somebody else has that name.')
        throw error
      }
    },
    'POST /api/admin/players/:id/rating': ({ params, body }) => {
      const rating = whole(body.rating, START_RATING, MAX_RATING, `Give a whole rating from ${START_RATING} to ${MAX_RATING}.`)
      const id = playerId(params.id)
      return change(id, 'rating', async (query, p) => {
        await query('update players set rating = $2, rev = rev + 1 where id = $1', [id, rating])
        return `${p.rating} → ${rating}`
      })
    },
    'POST /api/admin/players/:id/ink': ({ params, body }) => {
      const ink = whole(body.ink, 0, MAX_INK, `Give whole ink from 0 to ${MAX_INK}.`)
      const id = playerId(params.id)
      return change(id, 'ink', async (query, p) => {
        await query(`update players set progress = jsonb_set(progress, '{ink}', to_jsonb($2::int)), rev = rev + 1 where id = $1`, [id, ink])
        return `${p.ink} → ${ink}`
      })
    },
    'POST /api/admin/players/:id/recovery': async ({ params }) => {
      const id = playerId(params.id)
      const [p] = await db.query('select name from players where id = $1', [id])
      if (!p) throw missing()
      // Accounts writes the code by itself, so the line can only follow it. The code is never in the log.
      const recovery = await people.newRecovery(id)
      await note(db.query, 'recovery', id, p.name, 'new recovery code')
      return { recovery }
    },
    'DELETE /api/admin/players/:id': async ({ params }) => {
      const id = playerId(params.id)
      await db.together(async (query) => {
        const [p] = await query('select id from players where id = $1 for update', [id])
        if (!p) throw missing()
        await forget(query, id)
        await query('delete from players where id = $1', [id])
        await note(query, 'delete', id, '', '')
      })
      return {}
    },
    'GET /api/admin/duels': ({ query }) => {
      const player = query.get('player')
      return duels(
        player !== null && /^\d{1,15}$/.test(player) ? Number(player) : null,
        oneOf(query.get('mode'), ['story', 'ranked', 'friend']),
        oneOf<Outcome>(query.get('outcome'), ['win', 'lose', 'draw']),
        number(query.get('page'), 0, 0, 1e7),
      )
    },
    'GET /api/admin/battles': () => battles(),
    'GET /api/admin/spells': ({ query }) => spells(number(query.get('days'), 30, 1, 365)),
    'GET /api/admin/log': async ({ query }) => {
      const [[{ total }], rows] = await Promise.all([
        db.query('select count(*) as total from admin_log'),
        db.query(`select * from admin_log order by id desc limit ${PAGE} offset ${number(query.get('page'), 0, 0, 1e7) * PAGE}`),
      ])
      return { total: total as number, rows: rows.map(logOf) }
    },
  }

  return {
    'POST /api/admin/login': async ({ body, ip }) => {
      const right = secret()
      byAddress(ip)
      if (typeof body.key !== 'string' || !timingSafeEqual(digest(body.key), digest(right))) throw new Refusal('wrong', 'That key is not right.')
      const expiry = String(Date.now() + HOURS * 3_600_000)
      return { token: `${expiry}.${signature(expiry).toString('hex')}` }
    },
    ...Object.fromEntries(Object.entries(guarded).map(([route, answer]) => [route, async (ask: Ask) => {
      check(ask.token)
      return answer(ask)
    }])),
  }
}
