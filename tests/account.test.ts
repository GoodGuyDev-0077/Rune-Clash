// The account against a stubbed server: one that sleeps, loses answers, and is shared by two tabs or two devices.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanProgress } from '../src/progress.ts'
import type { Progress } from '../src/types.ts'
import type { Me } from '../src/wire.ts'

type Player = { rev: number; progress: Progress; name: string; rating: number; ban: Me['ban'] }

function server() {
  const players = new Map<string, Player>()
  const calls: { method: string; path: string; body: any; keepalive: boolean }[] = []
  const duels = new Set<string>()
  let made = 0
  const state = { down: false, hang: false, lose: false, players, calls, duels, add }
  function add(progress: Progress) {
    const token = `t${++made}`
    players.set(token, { rev: 1, progress: structuredClone(progress), name: progress.name, rating: progress.rating, ban: null })
    return token
  }
  const meOf = (p: Player): Me => ({ id: 1, name: p.name, guest: true, portal: false, rating: p.rating, place: null, rev: p.rev, progress: structuredClone(p.progress), ban: p.ban, notice: null })
  const answer = (status: number, body: object) => ({ ok: status < 400, json: async () => structuredClone(body) })

  function handle(path: string, body: any, token: string) {
    if (path === '/api/guest') {
      const made = add(body.progress)
      return answer(200, { token: made, me: meOf(players.get(made)!) })
    }
    if (path === '/api/login') return answer(200, { token: 't1', me: meOf(players.get('t1')!) })
    if (path === '/api/leaderboard') return answer(200, { top: [], me: null, players: 0 })
    const p = players.get(token)
    if (!p) return answer(401, { error: 'signedOut', message: 'Sign in again.' })
    if (path === '/api/me') return answer(200, meOf(p))
    if (path === '/api/me/progress') {
      if (body.rev !== p.rev) return answer(409, { error: 'behind', message: 'Newer.', me: meOf(p) })
      p.progress = body.progress
      return answer(200, { rev: ++p.rev })
    }
    if (path === '/api/duels') for (const d of body.duels) duels.add(d.key)
    if (path === '/api/ranked/ticket') {
      return p.ban ? answer(403, { error: 'banned', message: 'Banned.', ban: p.ban }) : answer(200, { ticket: 'x' })
    }
    return answer(200, {})
  }

  vi.stubGlobal('fetch', async (url: string, init: any) => {
    const path = url.replace('http://arena', '')
    const body = init.body && JSON.parse(init.body)
    calls.push({ method: init.method, path, body, keepalive: init.keepalive })
    if (state.down) throw new TypeError('offline')
    if (state.hang) return new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)))
    const result = handle(path, body, init.headers.Authorization?.slice(7))
    if (state.lose) {
      state.lose = false
      throw new TypeError('the answer was lost')
    }
    return result
  })
  return state
}

let kept: Map<string, string>
let full: boolean
let arena: ReturnType<typeof server>
const listeners: Record<string, () => void> = {}

/** A visit, or another tab: its own modules, the same store unless one is given. */
async function visit(store = kept) {
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error('full'); store.set(k, v) },
  })
  const { createAccount } = await import('../src/account.ts')
  const save = await import('../src/save.ts')
  const account = createAccount()
  const progress = save.loadProgress()
  account.open(progress)
  save.saveProgress(progress) // as src/main.ts does at every start
  const win = (xp = 10) => {
    progress.xp += xp
    save.saveProgress(progress)
  }
  return { account, progress, win, save: () => save.saveProgress(progress) }
}
const later = (ms = 10_000) => vi.advanceTimersByTimeAsync(ms)
const paths = () => arena.calls.map((c) => `${c.method} ${c.path}`)
const only = () => [...arena.players.values()][0]
const stored = () => JSON.parse(kept.get('runeclash.account') ?? '{}')

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_RELAY', 'http://arena')
  vi.stubGlobal('__BUILD__', 'b')
  vi.stubGlobal('addEventListener', (type: string, on: () => void) => { listeners[type] = on })
  vi.stubGlobal('document', { visibilityState: 'hidden', addEventListener: (type: string, on: () => void) => { listeners[type] = on } })
  // Node's own timer for this is not faked.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const stop = new AbortController()
    setTimeout(() => stop.abort(new Error('slow')), ms)
    return stop.signal
  })
  kept = new Map()
  full = false
  arena = server()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('the account', () => {
  it('sends nothing at the start of a visit, and makes a guest after the first duel', async () => {
    const tab = await visit()
    await later()
    expect(arena.calls).toEqual([])
    tab.win()
    await later()
    expect(paths()).toEqual(['POST /api/guest'])
    expect(tab.account.me?.progress.xp).toBe(10)
    expect(stored()).toMatchObject({ token: 't1', rev: 1, dirty: false })
  })

  it('keeps trying while the server sleeps, and gives up on a request that hangs', async () => {
    arena.hang = true
    const tab = await visit()
    tab.win()
    await later(60_000)
    expect(arena.calls.length).toBeGreaterThan(1)
    const ticket = tab.account.ticket()
    await later(40_000)
    expect(await ticket).toBe(null)
    arena.hang = false
    await later(120_000)
    expect(only().progress.xp).toBe(10)
  })

  it('does no harm when a save or a report is sent again after a lost answer', async () => {
    const tab = await visit()
    tab.win()
    await later()
    tab.progress.ink = 50
    tab.save()
    arena.lose = true
    await later(3000)
    tab.progress.ink = 20 // spent, with the same experience as the save the server took
    tab.save()
    await later()
    expect(only().progress.ink).toBe(20)
    expect(tab.progress.ink).toBe(20)
    arena.lose = true
    tab.account.report({ mode: 'story', battle: 'a', hard: false, outcome: 'win', seconds: 1, parries: 0, perfects: 0, level: 1, book: [], health: 1 })
    await later()
    expect(arena.duels.size).toBe(1)
    expect(stored().reports).toEqual([])
  })

  it('takes the newer save of another device, unless ours has more experience', async () => {
    const tab = await visit()
    tab.win()
    await later()
    only().rev = 5
    only().progress.xp = 100
    only().name = 'Renamed'
    tab.win()
    await later()
    expect([tab.progress.xp, tab.progress.name]).toEqual([100, 'Renamed'])
    only().rev = 9
    only().progress.xp = 40
    tab.win()
    await later()
    expect([only().progress.xp, tab.progress.xp]).toEqual([110, 110])
  })

  it('lets two tabs settle without fighting', async () => {
    const one = await visit()
    one.win(50)
    await later()
    const two = await visit()
    await later()
    one.win(50)
    await later()
    two.progress.ink = 7
    two.save()
    await later(300_000)
    expect([two.progress.xp, only().progress.xp]).toEqual([100, 100])
    const quiet = arena.calls.length
    await later(300_000)
    expect(arena.calls.length).toBe(quiet)
  })

  it('does not write its account back after another tab has logged out', async () => {
    const one = await visit()
    one.win(50)
    await later()
    const two = await visit()
    await later()
    const out = one.account.logOut()
    await later()
    await out
    two.win(1)
    await later()
    expect([two.progress.xp, stored().token, arena.players.size]).toEqual([0, '', 1])
  })

  it('starts as a guest again when the token has gone bad', async () => {
    const tab = await visit()
    tab.win()
    await later()
    arena.players.clear()
    tab.win()
    await later()
    expect(paths().at(-1)).toBe('POST /api/guest')
    expect(only().progress.xp).toBe(20)
  })

  it('plays on with a full store and with a broken one', async () => {
    kept.set('runeclash.account', '{"token":7,"reports":[null,{}],"moves":"x"')
    full = true
    const tab = await visit()
    tab.win()
    await later()
    tab.win()
    await later()
    expect([arena.players.size, only().progress.xp]).toEqual([1, 20])
  })

  it('leaves nothing of the account when logging out offline, after trying to save', async () => {
    const tab = await visit()
    tab.win()
    await later()
    arena.down = true
    tab.win()
    const out = tab.account.logOut()
    await later()
    await out
    expect(paths()).toContain('PUT /api/me/progress')
    expect(stored()).toEqual({ token: '', rev: 0, dirty: false, user: '', reports: [], moves: [] })
    expect([tab.progress.xp, tab.account.me]).toEqual([0, null])
  })

  it('replaces what is here on logging in', async () => {
    arena.add(cleanProgress({ version: 2, xp: 5, name: 'Old Hand' }))
    const tab = await visit()
    tab.progress.xp = 500
    await tab.account.logIn('Old Hand', 'secret')
    expect([tab.progress.xp, tab.progress.name]).toEqual([5, 'Old Hand'])
  })

  it('says it can\u2019t reach the arena, and until when a ban runs', async () => {
    const tab = await visit()
    arena.down = true
    await expect(tab.account.logIn('a', 'b')).rejects.toThrow('can’t be reached')
    arena.down = false
    expect(await tab.account.ticket()).toBe('x')
    only().ban = { until: null, reason: 'Cheating' }
    await expect(tab.account.ticket()).rejects.toThrow('for good. Reason: Cheating')
    expect(tab.account.me?.ban?.reason).toBe('Cheating')
  })

  it('sends at once when the page is hidden', async () => {
    const tab = await visit()
    tab.win()
    await later()
    tab.win()
    listeners.pagehide()
    await later(0)
    expect(arena.calls.at(-1)).toMatchObject({ path: '/api/me/progress', keepalive: true })
    expect(only().progress.xp).toBe(20)
  })
})

describe('signed in through the portal', () => {
  const token = (user: string) => `h.${btoa(JSON.stringify({ userId: user }))}.s`

  it('does not mix the saves of two users', async () => {
    let user = 'ann'
    const progressOf = new Map<string, string>()
    const inner = globalThis.fetch
    const sent: number[] = []
    vi.stubGlobal('fetch', async (url: string, init: any) => {
      if (!url.endsWith('/api/portal')) return inner(url, init)
      const body = JSON.parse(init.body)
      const who = atob(body.token.split('.')[1])
      sent.push(body.progress.xp)
      if (!progressOf.has(who)) progressOf.set(who, arena.add(body.progress))
      const id = progressOf.get(who)!
      const p = arena.players.get(id)!
      return { ok: true, json: async () => ({ token: id, me: { rev: p.rev, progress: p.progress, name: p.name, rating: p.rating } }) }
    })
    const start = async () => {
      vi.resetModules()
      const { portal } = await import('../src/portal.ts')
      Object.assign(portal, { passwords: false, token: async () => token(user) })
      vi.doMock('../src/portal.ts', () => ({ portal }))
      const tab = await visit()
      vi.doUnmock('../src/portal.ts')
      await later()
      return tab
    }
    const ann = await start()
    ann.win(70)
    await later()
    user = 'bob'
    const bob = await start()
    expect([bob.progress.xp, sent.at(-1)]).toEqual([0, 0])
    user = 'ann'
    expect((await start()).progress.xp).toBe(70)
  })
})
