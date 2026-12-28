// Players and how they prove who they are. The requests are described in src/wire.ts.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { DataSet, englishDataset, englishRecommendedTransformers, pattern, RegExpMatcher } from 'obscenity'
import { cleanProgress, newName, spellIds, VERSION } from '../src/progress.ts'
import { PAGES } from '../src/rules/fight.ts'
import { MAX_LEVEL } from '../src/rules/growth.ts'
import { BATTLES } from '../src/rules/ladder.ts'
import { START_RATING } from '../src/rules/rank.ts'
import type { Progress } from '../src/types.ts'
import type { Me, Session, Site } from '../src/wire.ts'
import { forget } from './admin.ts'
import type { Db, Query } from './db.ts'
import { limiter, Refusal, type Routes } from './http.ts'

export interface Accounts {
  routes: Routes
  /** The id of whoever holds this token. Refuses with 'signedOut'. */
  who(token: string | null): Promise<number>
  /** Everything about a player, as they see it. Refuses with 'missing'. */
  me(id: number): Promise<Me>
  /** They have played today. */
  played(id: number): Promise<void>
  /** A new recovery code. The old one is no longer good. Refuses for a guest, or for somebody from a portal. */
  newRecovery(id: number): Promise<string>
  /** The name as it will be shown. Refuses with 'invalid' when it is no name or a rude one, and with 'taken' when somebody else has it. */
  freeName(name: unknown, id: number | null): Promise<string>
}

/** Until then a new account brings along the rating its save claims. Everyone who played before there were accounts has had time to
 *  come back by then, and afterwards an edited save would still open the top of the board to every new guest. */
const IMPORT_ENDS = Date.parse('2027-02-01T00:00:00Z') // the end of 2027-01-31
const DAY = 86_400_000
/** Days without use after which a session is no longer good. */
const SESSION_DAYS = 180
const MAX_REPORTS = 50
const CRAZYGAMES_KEYS = 'https://userportal.crazygames.com/.well-known/jwks.json'
/** Which of their keys: the game asks for a token with IN_GAME_AUTH. The other one there is their old one. */
const CRAZYGAMES_KEY = 'ingame-auth'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const isObject = (x: unknown): x is Record<string, any> => typeof x === 'object' && x !== null && !Array.isArray(x)
const invalid = (message: string) => new Refusal('invalid', message)
/** Postgres: a unique index has it already. Somebody was faster. */
const isTaken = (error: unknown) => (error as { code?: string } | null)?.code === '23505'
const taken = () => new Refusal('taken', 'Somebody else has that name. Try another one.')

// Passwords

/** What OWASP recommends for 32 MB each. The free host has 512 MB in all, so only few are worked out at a time. */
const COST = { N: 2 ** 15, r: 8, p: 3 }
const AT_ONCE = 2
const MAX_WAITING = 10
let working = 0
const waiting: (() => void)[] = []

async function derive(password: string, salt: Buffer, cost: typeof COST): Promise<Buffer> {
  if (working < AT_ONCE) working++
  else if (waiting.length >= MAX_WAITING) throw new Refusal('often', 'Many players are signing in right now. Try again in a moment.')
  else await new Promise<void>((go) => waiting.push(go)) // takes over the place of whoever has finished
  try {
    return await new Promise((done, fail) => scrypt(password, salt, 32, { ...cost, maxmem: 256 * cost.N * cost.r }, (error, key) => (error ? fail(error) : done(key))))
  } finally {
    const next = waiting.shift()
    if (next) next()
    else working--
  }
}

const kept = (salt: Buffer, key: Buffer) => ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('$')
/** Fits no password. Checked when nobody has the name, so that it takes as long as a wrong password. */
const NOBODY = kept(randomBytes(16), randomBytes(32))

async function hashed(password: string): Promise<string> {
  const salt = randomBytes(16)
  return kept(salt, await derive(password, salt, COST))
}

async function fits(password: string, hash: string): Promise<boolean> {
  const [, N, r, p, salt, key] = hash.split('$')
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) }), Buffer.from(key, 'base64url'))
}

/** Normalized, because keyboards write the same letter in different ways. */
function passwordFrom(x: unknown): string {
  if (typeof x !== 'string' || x.length < 8 || x.length > 100) throw invalid('A password has 8 to 100 characters.')
  return x.normalize('NFKC')
}

/** 32 letters without I, O, 0 and 1, which look alike. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')
const codeHash = (code: string) => sha256(code.toUpperCase().replace(/[^A-Z\d]/g, ''))

// Names

const NAME = /^[a-z\d](?:[\w.]| (?! )){1,14}[a-z\d]$/i
/** The names CrazyGames gives. */
const THEIR_NAME = /^(?=.*[a-z\d])[\w.]{3,20}$/i
const RUDE = new RegExpMatcher({
  ...new DataSet<{ originalWord: string }>().addAll(englishDataset)
    .addPhrase((p) => p.setMetadata({ originalWord: 'missing in the package' })
      .addPattern(pattern`hitler`).addPattern(pattern`|nazi`).addPattern(pattern`|spic|`).addPattern(pattern`|coon|`).addPattern(pattern`|phuck`))
    .build(),
  ...englishRecommendedTransformers,
})

function isRude(name: string): boolean {
  const words = name.replace(/[_.]+/g, ' ')
  // Spaced out: "f u c k" and "ni gg er" by joining short pieces, "f uck" by joining single letters to what stands next to them.
  // Not everything is joined: "Finch Inkwell" and "Ian Allen" are fine.
  const pieces = words.replace(/(?<=(?<![a-z\d])[a-z\d]{1,2}) +(?=[a-z\d]{1,2}(?![a-z\d]))/gi, '')
  const letters = words.replace(/(?<=(?<![a-z\d])[a-z\d]) +| +(?=[a-z\d](?![a-z\d]))/gi, '')
  return [name, words, pieces, letters].some((text) => RUDE.hasMatch(text))
}

/** Names that others would take for one of us, also as 4dm1n or A d m i n. l counts as i, because 1 can be both. */
function isStaff(name: string): boolean {
  const words = name.toLowerCase().replace(/[_.]+/g, ' ').replace(/[l013457]/g, (c) => ({ l: 'i', 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' })[c]!)
  const joined = words.replaceAll(' ', '')
  return /(?<!b)admin|moderator|runeciash|officiai/.test(joined) || /\b(system|staff|mod)\b/.test(words) || joined === 'system'
}

function nameFrom(x: unknown, shape: RegExp): string {
  const name = typeof x === 'string' ? x.trim() : ''
  if (!shape.test(name)) throw invalid('A name has 3 to 16 letters or digits. Single spaces, _ and . can stand between them.')
  if (isRude(name) || isStaff(name)) throw invalid('That name can’t be used here. Try another one.')
  return name
}

// Saves

/** What comes over the wire has no version: the game has brought it up to date before. */
function progressFrom(x: unknown): Progress {
  if (!isObject(x)) throw invalid('That is not a save.')
  return cleanProgress({ ...x, version: VERSION })
}

/** What a new account starts with. */
function firstSave(x: unknown) {
  const progress = progressFrom(x)
  const rating = Date.now() < IMPORT_ENDS ? progress.rating : START_RATING
  // Only a name like those the game makes up: anything else was typed into the save, past every check.
  const name = /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(progress.name) && !isRude(progress.name) && !isStaff(progress.name) ? progress.name : newName()
  return { name, rating, imported: rating > START_RATING ? rating : null, progress: JSON.stringify({ ...progress, name, rating }) }
}

// Reports of duels

/** One row for the table, or null when it can't have happened. */
function duelFrom(x: unknown) {
  if (!isObject(x) || typeof x.key !== 'string' || !/^[\w-]{8,64}$/.test(x.key)) return null
  const story = x.mode === 'story'
  const battle = story ? BATTLES.find((b) => b.id === x.battle) : null
  if (story ? !battle : x.mode !== 'friend') return null
  if (typeof x.hard !== 'boolean' || ![null, 'win', 'lose', 'draw'].includes(x.outcome) || !Array.isArray(x.book)) return null
  const end = typeof x.at === 'string' ? Date.parse(x.at) : NaN
  if (![x.seconds, x.parries, x.perfects, x.level, x.health, end].every(Number.isFinite)) return null
  const within = (n: number, least: number, most: number) => Math.round(Math.min(most, Math.max(least, n)))
  const seconds = within(x.seconds, 0, 3600)
  return {
    key: x.key, mode: x.mode, battle: battle?.id ?? null, hard: story && x.hard, outcome: x.outcome, ended: x.outcome === null ? 'left' : 'done', seconds,
    at: new Date(within(end, Date.now() - 30 * DAY, Date.now()) - seconds * 1000).toISOString(), // the table wants its beginning
    foe_name: battle?.foes.map((f) => f.name).join(' and ') ?? '',
    parries: within(x.parries, 0, 1000), perfects: within(x.perfects, 0, 1000), level: within(x.level, 1, MAX_LEVEL), health: within(x.health, 0, 100),
    book: spellIds(x.book).slice(0, PAGES),
  }
}

/** gameId: the game's id at CrazyGames. Without it nobody can sign in through them. crazyKeys: theirs, unless a test brings its own. */
export function accounts(db: Db, { gameId, crazyKeys = createRemoteJWKSet(new URL(CRAZYGAMES_KEYS)) }: { gameId?: string; crazyKeys?: JWTVerifyGetKey } = {}): Accounts {
  const guests = limiter(20, 3600), signUps = limiter(10, 3600), logIns = limiter(10, 600), recoveries = limiter(5, 3600)
  // By name, against guesses from many addresses. Five minutes, so that whoever guesses at a name can't keep its owner out for long,
  // and more tries than one address has, so that one alone can't do it at all. Still under 6000 guesses a day.
  const logInsFor = limiter(20, 300), recoveriesFor = limiter(20, 300)
  const reports = limiter(120, 3600) // by player: far more than anybody can play
  let swept = 0

  async function startSession(query: Query, id: number): Promise<string> {
    if (Date.now() - swept > DAY) {
      swept = Date.now()
      await query('delete from sessions where used < now() - make_interval(days => $1)', [SESSION_DAYS])
    }
    const token = randomBytes(32).toString('base64url')
    await query('insert into sessions (hash, player) values ($1, $2)', [sha256(token), id])
    return token
  }

  const session = async (id: number, token: string): Promise<Session> => ({ token, me: await me(id) })

  async function who(token: string | null): Promise<number> {
    const hash = token && sha256(token)
    const [found] = hash
      ? await db.query(`select player, used < now() - interval '1 hour' as old from sessions where hash = $1 and used > now() - make_interval(days => $2)`, [hash, SESSION_DAYS])
      : []
    if (!found) throw new Refusal('signedOut', 'You are signed out. Sign in again.')
    if (found.old) await db.query('update sessions set used = now() where hash = $1', [hash])
    return found.player
  }

  async function me(id: number): Promise<Me> {
    const [p] = await db.query(`
      select p.*, case when p.duels > 0 and (p.banned_until is null or p.banned_until <= now()) then (
        select 1 + count(*) from players o where o.duels > 0 and (o.banned_until is null or o.banned_until <= now())
          and (o.rating > p.rating or (o.rating = p.rating and o.id < p.id))) end as place
      from players p where p.id = $1`, [id])
    if (!p) throw new Refusal('missing', 'There is no such player.')
    return {
      id: p.id, name: p.name, guest: p.login === null && p.portal_id === null, portal: p.portal_id !== null, rating: p.rating, place: p.place, rev: p.rev,
      progress: { ...p.progress, name: p.name, rating: p.rating },
      ban: !p.banned_until || p.banned_until <= new Date() ? null
        : { until: p.banned_until.getUTCFullYear() >= 9999 ? null : p.banned_until.toISOString(), reason: p.ban_reason },
      notice: p.notice,
    }
  }

  async function played(id: number): Promise<void> {
    await db.query(`
      with today as (insert into active (day, player) select (now() at time zone 'utc')::date, id from players where id = $1 on conflict do nothing)
      update players set seen = now() where id = $1 and seen < now() - interval '10 minutes'`, [id])
  }

  async function newRecovery(id: number): Promise<string> {
    const { guest, portal } = await me(id)
    if (guest || portal) throw invalid('Only a player with a password has a recovery code.')
    const code = newCode()
    await db.query('update players set recovery = $2 where id = $1', [id, codeHash(code)])
    return code
  }

  async function freeName(x: unknown, id: number | null, shape = NAME): Promise<string> {
    const name = nameFrom(x, shape)
    // Guests' names can be had by anyone. What a renamed player signs in with stays theirs.
    const others = await db.query(`
      select 1 from players where id is distinct from $2::bigint
        and ((lower(name) = lower($1) and (login is not null or portal_id is not null)) or lower(login) = lower($1)) limit 1`, [name, id])
    if (others.length) throw taken()
    return name
  }

  /** The player with this sign-in name and password, or a refusal that doesn't tell which was wrong. */
  async function knock(login: unknown, password: string): Promise<number> {
    const name = typeof login === 'string' ? login.trim() : ''
    const possible = NAME.test(name)
    if (possible) logInsFor(name.toLowerCase())
    const [p] = possible ? await db.query('select id, password from players where lower(login) = lower($1)', [name]) : []
    if (!(await fits(password, p?.password ?? NOBODY)) || !p) throw new Refusal('wrong', 'That name and password don’t fit together.')
    return p.id
  }

  /** What CrazyGames says about whoever holds this token. */
  async function vouched(token: unknown): Promise<{ portalId: string; username: string | null }> {
    if (!gameId) throw new Refusal('off', 'Signing in with CrazyGames is closed right now.')
    if (typeof token !== 'string') throw invalid('That is not a sign-in from CrazyGames.')
    const no = () => new Refusal('wrong', 'CrazyGames doesn’t confirm who you are. Reload the page.')
    const { payload, protectedHeader } = await jwtVerify(token, crazyKeys, { algorithms: ['RS256'], requiredClaims: ['exp'] }).catch((error) => {
      // Anything else means that their keys can't be had: that is not the player's fault.
      throw /^ERR_(JWT|JWS|JOSE_ALG|JOSE_NOT|JWKS_NO|JWKS_MULTIPLE)/.test(error?.code) ? no() : error
    })
    // A token from another game would let that game in as anyone who plays there.
    if (protectedHeader.kid !== CRAZYGAMES_KEY || String(payload.gameId) !== gameId || typeof payload.userId !== 'string' || !/^[\w-]{1,100}$/.test(payload.userId)) throw no()
    return { portalId: `crazygames:${payload.userId}`, username: typeof payload.username === 'string' ? payload.username : null }
  }

  /** Their name at CrazyGames, or null when it can't be used here. */
  const theirName = (username: string | null, id: number | null) => freeName(username, id, THEIR_NAME).catch((error) => {
    if (error instanceof Refusal && ['invalid', 'taken'].includes(error.code)) return null
    throw error
  })

  function madeUp(): string {
    let name: string
    do name = newName()
    while (name.length > 16) // with the digits it still has to be a validName
    return `${name} ${randomInt(100, 1000)}`
  }

  /** guest: who played in this browser until now. Their account becomes the player's, unless there is one already. */
  async function portalPlayer(portalId: string, username: string | null, save: unknown, guest: number | null): Promise<number> {
    const progress = progressFrom(save), first = firstSave(save)
    // Another try when two requests come at once, or the name went to somebody else in between.
    for (let tries = 0; tries < 5; tries++) {
      try {
        const [found] = await db.query('select id, portal_name from players where portal_id = $1', [portalId])
        if (found) {
          // Only a new name of theirs counts, or a name given by an admin would not last.
          if (username !== null && username !== found.portal_name) {
            await db.query('update players set name = coalesce($2, name), portal_name = $3 where id = $1', [found.id, await theirName(username, found.id), username])
          }
          if (guest !== null) await dropGuest(guest)
          return found.id
        }
        const name = await theirName(username, guest) ?? madeUp()
        if (guest !== null) {
          const [turned] = await db.query(`
            update players set portal_id = $2, portal_name = $3, name = $4,
              progress = case when $6::bigint >= coalesce((progress->>'xp')::bigint, 0) then $5::jsonb else progress end, rev = rev + 1
            where id = $1 and login is null and portal_id is null returning id`, [guest, portalId, username, name, JSON.stringify(progress), progress.xp])
          if (turned) return turned.id
          guest = null // it was somebody's account already
        }
        const [added] = await db.query(`
          insert into players (name, portal_id, portal_name, site, progress, rating, imported) values ($1, $2, $3, 'crazygames', $4::jsonb, $5, $6) returning id`,
        [name, portalId, username, first.progress, first.rating, first.imported])
        return added.id
      } catch (error) {
        if (!isTaken(error)) throw error
      }
    }
    throw new Error('No name was free')
  }

  /** A guest whose player has an account already is of no more use, unless there are ranked duels or a ban to remember. */
  async function dropGuest(id: number): Promise<void> {
    await db.together(async (query) => {
      const gone = await query(`
        delete from players where id = $1 and login is null and portal_id is null and duels = 0 and banned_until is null
          and not exists (select 1 from duels where mode = 'ranked' and (player = $1 or foe = $1)) returning id`, [id])
      if (gone.length) await forget(query, id)
    })
  }

  const routes: Routes = {
    async 'POST /api/guest'({ body, ip }) {
      const site: Site = body.site
      if (site !== 'site' && site !== 'crazygames') throw invalid('That is not a place to play.')
      const { name, progress, rating, imported } = firstSave(body.progress)
      guests(ip)
      const [id, token] = await db.together(async (query) => {
        const [p] = await query('insert into players (name, site, progress, rating, imported) values ($1, $2, $3::jsonb, $4, $5) returning id', [name, site, progress, rating, imported])
        return [p.id as number, await startSession(query, p.id)] as const
      })
      return session(id, token)
    },

    async 'POST /api/signup'({ body, token, ip }) {
      const id = await who(token)
      const again = () => invalid('You have an account already.')
      if (!(await me(id)).guest) throw again()
      const password = passwordFrom(body.password)
      const name = await freeName(body.name, id)
      signUps(ip) // only now, so that looking for a free name costs no tries
      const hash = await hashed(password), recovery = newCode()
      const done = await db.query(`
        update players set name = $2, login = $2, password = $3, recovery = $4 where id = $1 and login is null and portal_id is null returning id`,
      [id, name, hash, codeHash(recovery)]).catch((error) => {
        throw isTaken(error) ? taken() : error
      })
      if (!done.length) throw again()
      return { me: await me(id), recovery }
    },

    async 'POST /api/login'({ body, ip }) {
      const password = passwordFrom(body.password)
      logIns(ip)
      const id = await knock(body.name, password)
      return session(id, await startSession(db.query, id))
    },

    async 'POST /api/recover'({ body, ip }) {
      const password = passwordFrom(body.password)
      recoveries(ip)
      const wrong = () => new Refusal('wrong', 'That name and recovery code don’t fit together.')
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!NAME.test(name) || typeof body.recovery !== 'string') throw wrong()
      recoveriesFor(name.toLowerCase())
      const old = codeHash(body.recovery)
      const [p] = await db.query('select id from players where lower(login) = lower($1) and recovery = $2', [name, old])
      if (!p) throw wrong()
      const hash = await hashed(password), recovery = newCode()
      const token = await db.together(async (query) => {
        // Asks for the old code again: it is good once, also for two at the same time.
        const done = await query('update players set password = $2, recovery = $3 where id = $1 and recovery = $4 returning id', [p.id, hash, codeHash(recovery), old])
        if (!done.length) throw wrong()
        await query('delete from sessions where player = $1', [p.id])
        return startSession(query, p.id)
      })
      return { ...await session(p.id, token), recovery }
    },

    async 'POST /api/portal'({ body, token }) {
      const { portalId, username } = await vouched(body.token)
      const guest = await who(token).catch((error) => {
        if (error instanceof Refusal && error.code === 'signedOut') return null // they come with CrazyGames' word, not with this
        throw error
      })
      const id = await portalPlayer(portalId, username, body.progress, guest)
      return session(id, await startSession(db.query, id))
    },

    async 'POST /api/logout'({ token }) {
      if (token) await db.query('delete from sessions where hash = $1', [sha256(token)])
      return {}
    },

    async 'GET /api/me'({ token }) {
      const mine = await me(await who(token))
      // Only the one that was read: a newer one waits for the next time.
      if (mine.notice !== null) await db.query('update players set notice = null where id = $1 and notice = $2', [mine.id, mine.notice])
      return mine
    },

    async 'PUT /api/me/progress'({ body, token }) {
      const id = await who(token)
      if (!Number.isSafeInteger(body.rev)) throw invalid('That is not a save.')
      const progress = progressFrom(body.progress)
      // Nobody loses experience, so a save with less of it is an old one, whatever its rev says.
      const [saved] = await db.query(`
        update players set progress = $2::jsonb, rev = rev + 1 where id = $1 and rev = $3::bigint and coalesce((progress->>'xp')::bigint, 0) <= $4::bigint returning rev`,
      [id, JSON.stringify(progress), body.rev, progress.xp])
      if (!saved) throw new Refusal('behind', 'You have played on somewhere else since. That save is used now.', { me: await me(id) })
      await played(id)
      return { rev: saved.rev }
    },

    async 'DELETE /api/me'({ body, token, ip }) {
      const id = await who(token)
      const [p] = await db.query('select login, password from players where id = $1', [id])
      if (p?.login) {
        const password = passwordFrom(body.password)
        logIns(ip)
        if (!(await fits(password, p.password))) throw new Refusal('wrong', 'That is not your password.')
      }
      await db.together(async (query) => {
        await forget(query, id)
        await query('delete from players where id = $1', [id])
      })
      return {}
    },

    async 'POST /api/duels'({ body, token }) {
      const id = await who(token)
      if (!Array.isArray(body.duels) || body.duels.length > MAX_REPORTS) throw invalid(`Send up to ${MAX_REPORTS} duels.`)
      // One that can't be true is left out: if it were refused, the game would send it forever, and the others with it.
      const rows = body.duels.map(duelFrom).filter((d: unknown) => d !== null)
      if (!rows.length) return {}
      reports(String(id))
      await db.query(`
        insert into duels (player, site, key, mode, battle, hard, outcome, ended, seconds, at, foe_name, parries, perfects, level, health, book)
        select p.id, p.site, d.* from players p, jsonb_to_recordset($2::jsonb) as d (key text, mode text, battle text, hard boolean, outcome text, ended text,
          seconds integer, at timestamptz, foe_name text, parries integer, perfects integer, level integer, health integer, book text[])
        where p.id = $1 on conflict (key) do nothing`, [id, JSON.stringify(rows)])
      await played(id)
      return {}
    },
  }

  return { routes, who, me, played, newRecovery, freeName: (name, id) => freeName(name, id) }
}
