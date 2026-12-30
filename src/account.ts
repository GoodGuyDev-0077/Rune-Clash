// The player's account: keeps the save on the server and in this browser the same, and asks for everything ranked.
import { portal } from './portal.ts'
import { cleanProgress, VERSION } from './progress.ts'
import { loadProgress, saveProgress, saves } from './save.ts'
import type { Account, Progress } from './types.ts'
import type { Board, BotDuel, DuelReport, Me, Rated, Refused, Session } from './wire.ts'

declare const __BUILD__: string

const KEY = 'runeclash.account'
const OFFLINE = 'The arena can’t be reached. Check your connection and try again.'
/** Milliseconds: a request gets this long, and less when the player is waiting to leave. */
const PATIENCE = 15_000
const HURRY = 5000
/** Changes go up this long after the last one. After a failure the pauses double, up to the longest. */
const SETTLE = 3000
const RETRY = 2000
const LONGEST = 60_000
/** The server takes the moves of a bot duel for this long. */
const HOUR = 3_600_000
const MAX_REPORTS = 100

/** token: ''  without an account. rev: of the server's save that ours is based on. user: who the portal said we are. */
type Mine = { token: string; rev: number; dirty: boolean; user: string }
type Moves = { id: number; moves: number[]; until: number }
type Kept = Mine & { reports: DuelReport[]; moves: Moves[] }

class No extends Error {
  refused: Refused
  constructor(refused: Refused) {
    super(refused.message)
    this.refused = refused
  }
}
const code = (e: unknown) => (e instanceof No ? e.refused.error : null)
/** The server has made up its mind: sending the same again is no use. */
const final = (e: unknown) => e instanceof No && !['signedOut', 'often', 'off'].includes(e.refused.error)
const sentence = (e: unknown) => (e instanceof No && e.refused.error !== 'off' ? e.message : OFFLINE)

/** Whether two saves hold the same. Name and rating are the server's business. */
const same = (a: Progress, b: Progress) => {
  const bare = (p: Progress) => JSON.stringify(cleanProgress({ ...p, version: VERSION, name: 'x', rating: 0 }))
  return bare(a) === bare(b)
}

/** Only to notice that it is somebody else. The server is what checks the token. */
function userOf(token: string): string {
  try {
    return String(JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).userId)
  } catch {
    return token
  }
}

/** What was stored, with everything that can't be true left out. */
function checked(raw: any): Kept {
  const list = (x: unknown): any[] => (Array.isArray(x) ? x : [])
  return {
    token: typeof raw?.token === 'string' && /^[\w.-]{1,200}$/.test(raw.token) ? raw.token : '',
    rev: Number.isSafeInteger(raw?.rev) ? raw.rev : 0,
    dirty: raw?.dirty === true,
    user: typeof raw?.user === 'string' ? raw.user.slice(0, 200) : '',
    reports: list(raw?.reports).filter((r) => typeof r?.key === 'string' && /^\w{1,64}$/.test(r.key) && typeof r.at === 'string' && (r.mode === 'story' || r.mode === 'friend')).slice(-MAX_REPORTS),
    moves: list(raw?.moves).filter((m) => Number.isSafeInteger(m?.id) && Array.isArray(m.moves) && m.moves.every(Number.isSafeInteger) && Number.isFinite(m.until) && m.until <= Date.now() + HOUR),
  }
}

export function createAccount(): Account {
  let progress: Progress
  let mine: Mine = { token: '', rev: 0, dirty: false, user: '' }
  let reports: DuelReport[] = []
  let moves: Moves[] = []
  let me: Me | null = null
  /** The server's save has been seen since the token was taken. */
  let known = false
  /** The next save from the server replaces ours, whatever ours holds. */
  let replace = false
  /** The portal has been asked who is playing. */
  let asked = true
  /** The store can't be written: what it holds is old, and memory is what counts. */
  let blocked = false
  /** Progress as last seen, to tell a change from a save of the same. */
  let mark = ''
  /** Saves that were sent and never answered: the server may hold one of them. */
  let unsure: Progress[] = []
  const results = new Map<number, Rated>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let pause = 0
  let patience = PATIENCE
  let line: Promise<unknown> = Promise.resolve()

  const read = (): Kept | null => {
    try {
      const raw = portal.store.getItem(KEY)
      return raw === null ? null : checked(JSON.parse(raw))
    } catch {
      return null // blocked or broken
    }
  }
  /** Writes what is known. The lists are taken from the store first, as another tab may have added to them. */
  function keep(change?: () => void): void {
    const stored = blocked ? null : read()
    if (stored && stored.token === mine.token) ({ reports, moves } = stored)
    change?.()
    try {
      portal.store.setItem(KEY, JSON.stringify({ ...mine, reports, moves }))
      blocked = false
    } catch {
      blocked = true
    }
  }
  /** The save and what is known about it are written together, so that they always belong to each other. */
  function stamp(): void {
    mark = JSON.stringify(progress) // so that this save is not taken for a change
    saveProgress(progress)
    keep()
  }

  /** Another tab has signed in or out: this one goes along instead of writing its own account back. */
  function follow(): boolean {
    const stored = blocked ? null : read()
    if (!stored || stored.token === mine.token) return false
    const had = mine.token
    const { token, user, dirty } = stored
    mine = { token, user, rev: -1, dirty: false }
    ;({ reports, moves } = stored)
    me = null
    known = false
    unsure = []
    if (had) {
      replace = true
      // Not dirty and no token: they logged out there.
      Object.assign(progress, !token && !dirty ? cleanProgress(null) : loadProgress())
      mark = JSON.stringify(progress)
      if (!token && !dirty) saveProgress(progress)
    }
    account.changed()
    soon(0)
    return true
  }

  async function call<T>(method: string, path: string, body?: object, { auth = true, keepalive = false, wait = patience } = {}): Promise<T> {
    const headers: Record<string, string> = {}
    if (body) headers['Content-Type'] = 'application/json'
    if (auth && mine.token) headers.Authorization = `Bearer ${mine.token}`
    const base = (import.meta.env.VITE_RELAY || location.origin).replace(/\/$/, '')
    const response = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), keepalive, signal: AbortSignal.timeout(wait) })
    const data: any = await response.json()
    if (auth && follow()) throw new Error('Another account by now')
    if (response.ok && data && typeof data === 'object') return data
    if (typeof data?.error === 'string' && typeof data.message === 'string') throw new No(data)
    throw new Error('No answer')
  }

  /** The server's account and ours are brought together. */
  function meet(theirs: Me): void {
    if (!Number.isSafeInteger(theirs?.rev) || !theirs.progress) throw new Error('No answer')
    const ours = !replace && (theirs.rev === mine.rev ? mine.dirty : progress.xp > theirs.progress.xp)
    if (!ours) Object.assign(progress, cleanProgress({ ...theirs.progress, version: VERSION }))
    mine.dirty = ours
    mine.rev = theirs.rev
    replace = false
    known = true
    take(theirs)
  }
  function take(theirs: Me): void {
    me = theirs
    progress.name = theirs.name
    progress.rating = theirs.rating
    stamp()
    account.changed()
  }

  async function join(): Promise<void> {
    const sent = structuredClone(progress)
    const session = await call<Session>('POST', '/api/guest', { progress: sent, site: portal.passwords ? 'site' : 'crazygames' })
    mine.token = session.token
    mine.rev = session.me.rev
    mine.dirty = !same(progress, sent)
    known = true
    take(session.me)
  }

  /** On a portal with accounts of its own, asks who is playing. Once every visit. */
  async function vouch(): Promise<void> {
    let token: string | null
    try {
      token = await portal.token()
    } catch (e) {
      if (mine.user) throw e
      asked = true // nobody was signed in before either: they are a guest
      return
    }
    const user = token ? userOf(token) : ''
    if (mine.user && user !== mine.user) {
      // Somebody else than last time. What the other left unsaved goes up first, and none of it stays.
      if (mine.token && mine.dirty) await push().catch(() => {})
      startOver()
    }
    if (token) {
      const another = user !== mine.user
      const session = await call<Session>('POST', '/api/portal', { token, progress }) // with a guest's own token, so that the guest becomes the account
      mine.token = session.token
      mine.user = user
      replace ||= another
      meet(session.me)
    }
    asked = true
  }

  async function push(): Promise<void> {
    for (let tries = 0; mine.dirty && tries < 3; tries++) {
      const sent = structuredClone(progress)
      try {
        const { rev } = await call<{ rev: number }>('PUT', '/api/me/progress', { rev: mine.rev, progress: sent })
        saved(rev, sent)
      } catch (e) {
        if (code(e) === 'invalid') {
          mine.dirty = false // it would be refused for ever
          return keep()
        }
        const theirs = e instanceof No && e.refused.error === 'behind' ? e.refused.me : undefined
        if (!theirs) {
          if (!(e instanceof No)) unsure = [...unsure.slice(-4), sent]
          throw e
        }
        if (!unsure.some((p) => same(p, theirs.progress))) meet(theirs)
        else {
          // It is our own save, whose answer was lost.
          mine.rev = theirs.rev
          mine.dirty = !same(progress, theirs.progress)
          unsure = []
          take(theirs)
        }
      }
    }
  }
  function saved(rev: number, sent: Progress): void {
    mine.rev = rev
    mine.dirty = !same(progress, sent)
    unsure = []
    if (me) me = { ...me, rev, progress: sent }
    stamp()
  }

  /** Everything that waits, in order. Throws when the server can't be reached. */
  async function sync(): Promise<void> {
    follow()
    if (!asked) await vouch()
    if (!mine.token) {
      if (!mine.dirty && !reports.length && !moves.length) return
      await join()
    }
    if (!known) meet(await call<Me>('GET', '/api/me'))
    await push()
    for (const duel of [...moves]) {
      if (duel.until > Date.now()) {
        try {
          const result = await call<Rated>('POST', `/api/ranked/bot/${duel.id}`, { moves: duel.moves })
          results.set(duel.id, result)
          account.rated(result)
        } catch (e) {
          if (!final(e)) throw e
          known = false // it may have been settled already, and only the answer was lost
        }
      }
      keep(() => { moves = moves.filter((m) => m.id !== duel.id) })
    }
    while (reports.length) {
      const batch = reports.slice(0, 50)
      try {
        await call('POST', '/api/duels', { duels: batch })
      } catch (e) {
        if (!final(e)) throw e
      }
      keep(() => { reports = reports.filter((r) => !batch.some((b) => b.key === r.key)) })
    }
  }

  /** The token is no good any more: they are a guest again, with the save that is here. */
  function forget(): void {
    mine.token = ''
    mine.rev = 0
    mine.dirty ||= progress.xp > 0
    moves = []
    me = null
    known = false
    asked = portal.passwords
    keep()
    account.changed()
  }
  async function signedIn<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (e) {
      if (code(e) !== 'signedOut') throw e
      forget()
      return work()
    }
  }

  /** One thing at a time, so that no answer lands on an account that has changed in the meantime. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = line.then(work)
    line = result.catch(() => {})
    return result
  }
  const pending = () => !asked || (mine.token ? !known || mine.dirty || !!(reports.length || moves.length) : mine.dirty || !!(reports.length || moves.length))
  function soon(ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(run, ms)
  }
  async function run(): Promise<void> {
    try {
      await inTurn(() => signedIn(sync))
      pause = 0
      if (pending()) soon(SETTLE)
    } catch {
      pause = Math.min(LONGEST, pause * 2 || RETRY)
      if (pending()) soon(pause)
    }
  }

  /** A last try before what is here is let go. */
  async function hurry(): Promise<void> {
    patience = HURRY
    await sync().catch(() => {})
    patience = PATIENCE
  }
  /** Nothing of the account stays here, and the save is a new one. */
  function startOver(): void {
    mine = { token: '', rev: 0, dirty: false, user: '' }
    reports = []
    moves = []
    unsure = []
    me = null
    known = false
    replace = false
    Object.assign(progress, cleanProgress(null))
    stamp()
    account.changed()
  }

  const forPlayer = <T>(work: Promise<T>) => work.catch((e) => { throw new Error(sentence(e)) })
  const enter = <T extends Session>(path: string, body: object) => forPlayer(inTurn(async () => {
    follow()
    if (mine.token && mine.dirty) await hurry()
    const session = await call<T>('POST', path, body, { auth: false })
    mine = { token: session.token, rev: -1, dirty: false, user: '' }
    reports = []
    moves = []
    unsure = []
    replace = true
    meet(session.me)
    return session
  }))

  /** A request for the ranked line: everything saved first, and a guest account if there is none. */
  async function ranked<T>(path: string): Promise<T> {
    try {
      return await inTurn(() => signedIn(async () => {
        await sync()
        if (!mine.token) await join()
        return call<T>('POST', path, { build: __BUILD__ })
      }))
    } catch (e) {
      if (pending()) soon(RETRY)
      throw e
    }
  }

  /** The page is going away: what is unsaved is sent without waiting its turn. */
  function leave(): void {
    if (follow() || !asked || !mine.token || !mine.dirty) return
    const sent = structuredClone(progress)
    const token = mine.token
    unsure = [...unsure.slice(-4), sent]
    call<{ rev: number }>('PUT', '/api/me/progress', { rev: mine.rev, progress: sent }, { keepalive: true })
      .then(({ rev }) => { if (mine.token === token) saved(rev, sent) }, () => {}) // the usual way tries again
  }

  const account: Account = {
    get me() { return me },
    changed: () => {},
    open(save) {
      progress = save
      mark = JSON.stringify(progress)
      asked = portal.passwords
      const stored = read()
      if (stored) {
        const { reports: r, moves: m, ...rest } = stored
        mine = rest
        reports = r
        moves = m
      }
      saves.changed = () => {
        if (JSON.stringify(progress) === mark) return
        mark = JSON.stringify(progress)
        if (follow()) return
        mine.dirty = true
        keep()
        soon(SETTLE)
      }
      addEventListener('pagehide', leave)
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave() })
      soon(0)
    },
    async reach(seconds) {
      const until = Date.now() + seconds * 1000
      for (;;) {
        try {
          await call('GET', '/api/leaderboard', undefined, { wait: Math.max(1, Math.min(PATIENCE, until - Date.now())) })
          if (pending()) soon(0)
          return true
        } catch {
          if (Date.now() + RETRY >= until) return false
          await new Promise((done) => setTimeout(done, RETRY))
        }
      }
    },
    signUp: (name, password) => forPlayer(inTurn(() => signedIn(async () => {
      await sync() // so that the answer's save is not older than ours
      if (!mine.token) await join()
      const { me: theirs, recovery } = await call<{ me: Me; recovery: string }>('POST', '/api/signup', { name, password })
      meet(theirs)
      return recovery
    }))),
    logIn: async (name, password) => { await enter('/api/login', { name, password }) },
    recover: async (name, recovery, password) => (await enter<Session & { recovery: string }>('/api/recover', { name, recovery, password })).recovery,
    logOut: () => inTurn(async () => {
      follow()
      if (mine.token) {
        if (mine.dirty || reports.length || moves.length) await hurry()
        // Not waited for: offline, the token is forgotten here all the same.
        if (mine.token) call('POST', '/api/logout', {}).catch(() => {})
      }
      startOver()
    }),
    remove: (password) => forPlayer(inTurn(async () => {
      follow()
      if (mine.token) await call('DELETE', '/api/me', password === null ? {} : { password })
      startOver()
    })),
    board: () => forPlayer((async () => {
      const board = await call<Board>('GET', '/api/leaderboard')
      if (me && board.me && me.place !== board.me.place) {
        me = { ...me, place: board.me.place }
        account.changed()
      }
      return board
    })()),
    report(duel) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, '0')).join('') // randomUUID needs https
      follow()
      keep(() => { reports = [...reports, { ...duel, key, at: new Date().toISOString() }].slice(-MAX_REPORTS) })
      soon(SETTLE)
    },
    async ticket() {
      try {
        return (await ranked<{ ticket: string }>('/api/ranked/ticket')).ticket
      } catch (e) {
        // Their rules are not the server's: waiting doesn't help, loading the page again does.
        if (e instanceof No && e.refused.error === 'invalid') throw e
        const ban = e instanceof No && e.refused.error === 'banned' ? e.refused.ban : undefined
        if (!ban) return null
        if (me) me = { ...me, ban }
        account.changed()
        const until = ban.until ? `until ${new Date(ban.until).toLocaleString()}` : 'for good'
        throw new Error(`You are banned from ranked duels ${until}. Reason: ${ban.reason}`)
      }
    },
    bot: () => ranked<BotDuel>('/api/ranked/bot').catch(() => null),
    async finish(id, played) {
      follow()
      keep(() => { moves = [...moves, { id, moves: played, until: Date.now() + HOUR }] })
      await inTurn(() => signedIn(sync)).catch(() => soon(RETRY))
      return results.get(id) ?? null
    },
    rated(result) {
      progress.rating = result.after
      if (me) me = { ...me, rating: result.after }
      mark = JSON.stringify(progress) // the server knows already
      saveProgress(progress)
      account.changed()
    },
    refresh() {
      known = false
      soon(SETTLE)
    },
  }
  return account
}
