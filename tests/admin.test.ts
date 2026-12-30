import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Accounts } from '../server/accounts.ts'
import { admin, forget } from '../server/admin.ts'
import { testDb } from './arena.ts'
import { answerer, Refusal } from '../server/http.ts'

const KEY = 'a long enough admin key'
const db = testDb()
const people = {
  freeName: async (name: unknown) => {
    if (name === 'Rude') throw new Refusal('invalid', 'Choose another name.')
    return String(name)
  },
  newRecovery: async () => 'CODE-1234',
} as unknown as Accounts
const online = () => ({ rooms: 2, waiting: 1 })
const handle = answerer(admin(db, people, { key: KEY, online }))
const server = createServer((request, response) => handle(request, response, () => response.end()))
server.keepAliveTimeout = 120_000
let base = ''
let token = ''

async function call<T = any>(method: string, path: string, body?: object, auth: string | null = token): Promise<{ status: number; body: T }> {
  const response = await fetch(base + path, {
    method, body: body ? JSON.stringify(body) : undefined, headers: auth ? { authorization: `Bearer ${auth}` } : {},
  })
  return { status: response.status, body: await response.json() as T }
}
const get = async <T = any>(path: string) => (await call<T>('GET', `/api/admin/${path}`)).body
const signed = (expiry: number, key = KEY) => `${expiry}.${createHmac('sha256', key).update(String(expiry)).digest('hex')}`
/** UTC midnight of today, and days and hours from there. */
const at = (day: number, hour = 12) => new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 + day * 86_400_000 + hour * 3_600_000)
const dayOf = (day: number) => at(day).toISOString().slice(0, 10)

async function player(name: string, more: Record<string, unknown> = {}): Promise<number> {
  const row = { name, progress: JSON.stringify({ xp: 0, won: 0, ink: 10, rating: 1000, name }), ...more }
  const keys = Object.keys(row)
  const [{ id }] = await db.query(`insert into players (${keys}) values (${keys.map((_, i) => `$${i + 1}`)}) returning id`, Object.values(row))
  return id
}
async function duel(row: Record<string, unknown>) {
  const keys = Object.keys(row)
  await db.query(`insert into duels (${keys}) values (${keys.map((_, i) => `$${i + 1}`)})`, Object.values(row))
}
let ada = 0, bo = 0, cy = 0

beforeAll(async () => {
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  token = (await call('POST', '/api/admin/login', { key: KEY }, null)).body.token
  // ada joined 8 days ago and was back 1 and 7 days later. bo joined a second before midnight yesterday, cy a second after.
  ada = await player('Ada', { login: 'ada', joined: at(-8), seen: at(0, 0), rating: 1200, duels: 2, wins: 1, progress: JSON.stringify({ xp: 100, won: 2, ink: 10 }) })
  bo = await player('Bo_%', { login: 'bo', joined: at(-1, 24 - 1 / 3600), imported: 1500, rating: 1100 })
  cy = await player('Cyrus', { joined: at(0, 1 / 3600), banned_until: at(9), ban_reason: 'x' })
  await db.query(`insert into active (day, player) values ($1, $4), ($2, $4), ($3, $5)`, [dayOf(-7), dayOf(-1), dayOf(0), ada, bo])
  // ada beat bo, and ada left a duel with a bot.
  await duel({ mode: 'ranked', ended: 'done', at: at(-1, 24 - 1 / 3600), seconds: 90, outcome: 'win', player: ada, foe: bo, before: 1180, after: 1200, foe_before: 1120, foe_after: 1100,
    book: '{ember,fireball}', foe_book: '{ember}', casts: '{"ember":3}', foe_casts: '{"ember":2}', runes: 10, perfects: 5, parries: 4, foe_runes: 4, foe_perfects: 1 })
  await duel({ mode: 'ranked', ended: 'left', at: at(0, 1 / 3600), seconds: 30, outcome: 'lose', player: ada, bot: true, foe_name: 'Wren Hearth', before: 1200, after: 1190, book: '{ember}' })
  await duel({ mode: 'ranked', ended: 'broken', at: at(0, 1 / 3600), player: bo, foe: cy })
  await duel({ mode: 'story', ended: 'done', at: at(0, 1 / 3600), seconds: 60, outcome: 'win', player: ada, battle: 'prologue', bot: true, foe_name: 'Isaura Nine' })
  await duel({ mode: 'story', ended: 'left', at: at(0, 1 / 3600), seconds: 20, player: bo, battle: 'prologue', bot: true, foe_name: 'Isaura Nine' })
})
afterAll(async () => {
  server.closeAllConnections()
  server.close()
  await db.close()
})

test('without a good key the admin side is off, and the development key only counts in development', async () => {
  const login = (key: string | undefined, body = key) => admin(db, people, { key, online })['POST /api/admin/login']({ body: { key: body }, ip: 'a' } as any)
  for (const key of [undefined, '', 'short key']) await expect(login(key)).rejects.toMatchObject({ code: 'off' })
  await expect(admin(db, people, { online })['GET /api/admin/log']({ token, query: new URLSearchParams() } as any)).rejects.toMatchObject({ code: 'off' })
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('RENDER', '')
  await expect(login('admin')).resolves.toHaveProperty('token')
  vi.stubEnv('RENDER', 'true')
  await expect(login('admin')).rejects.toMatchObject({ code: 'off' })
  vi.stubEnv('RENDER', '')
  vi.stubEnv('NODE_ENV', 'production')
  await expect(login('admin')).rejects.toMatchObject({ code: 'off' })
  vi.unstubAllEnvs()
})

test('tries to sign in are counted for each address, and those of strangers never lock the owner out', async () => {
  const login = admin(db, people, { key: KEY, online })['POST /api/admin/login']
  const code = (ip: string, key: unknown = 'no') => login({ body: { key }, ip } as any).then(() => 'in', (e: Refusal) => e.code)
  for (let i = 0; i < 5; i++) expect(await code('a', i ? 'no' : ['no'])).toBe('wrong')
  expect(await code('a', KEY)).toBe('often')
  for (let i = 0; i < 100; i++) await code(`b${i}`)
  expect(await code('c', KEY)).toBe('in')
})

test('only a whole, fresh token of the admin opens anything', async () => {
  expect((await call('GET', '/api/admin/log')).status).toBe(200)
  const [expiry, mac] = token.split('.')
  const bad = [null, 'x'.repeat(43), `${Number(expiry) + 1}.${mac}`, `${expiry}.${mac.slice(0, -1)}${mac.endsWith('0') ? '1' : '0'}`, signed(Date.now() - 1), signed(Date.now() + 1e6, 'another long key!!'), `${expiry}.${mac.slice(2)}`]
  for (const t of bad) expect((await call('GET', '/api/admin/log', undefined, t)).body.error).toBe('signedOut')
  for (const route of ['overview', 'players', `players/${ada}`, 'duels', 'battles', 'spells']) expect((await call('GET', `/api/admin/${route}`, undefined, null)).status).toBe(401)
  expect((await call('DELETE', `/api/admin/players/${ada}`, undefined, null)).status).toBe(401)
  expect(Number(expiry) - Date.now()).toBeGreaterThan(11.9 * 3_600_000)
})

test('the overview counts each day from midnight in UTC, empty days too', async () => {
  const o = await get('overview?days=3')
  expect(o.now).toEqual({ rooms: 2, waiting: 1 })
  expect(o.players).toEqual({ total: 3, named: 2, banned: 1 })
  expect(o.days).toEqual([
    { day: dayOf(-2), joined: 0, active: 0, story: 0, ranked: 0, friend: 0, minutes: 0 },
    { day: dayOf(-1), joined: 1, active: 1, story: 0, ranked: 1, friend: 0, minutes: 2 },
    { day: dayOf(0), joined: 1, active: 1, story: 2, ranked: 2, friend: 0, minutes: 2 },
  ])
  // ada of one player for day 7. Day 1: ada was back, bo was too (today).
  expect(o.back).toEqual({ day1: 1, day7: 1, day30: null })
  expect(o.ranked).toEqual({ bots: 1, people: 1, broken: 1 })
  expect((await get('overview?days=99999')).days).toHaveLength(365)
  expect((await get('overview?days=0')).days).toHaveLength(1)
  expect((await get('overview?days=1;drop')).days).toHaveLength(30)
})

test('the search takes text as text, and filters and sorts fall back', async () => {
  const names = async (query: string) => (await get(`players?${query}`)).rows.map((r: any) => r.name)
  expect(await names('q=ad')).toEqual(['Ada'])
  expect(await names('q=BO')).toEqual(['Bo_%'])
  expect(await names('q=%25')).toEqual(['Bo_%'])
  expect(await names('q=_')).toEqual(['Bo_%'])
  expect(await names(`q=%23${cy}`)).toEqual(['Cyrus'])
  expect(await names(`q=${encodeURIComponent(`'; drop table players; --\\`)}`)).toEqual([])
  expect(await names('q=%00&sort=name')).toEqual(['Ada', 'Bo_%', 'Cyrus'])
  expect(await names('show=guests')).toEqual(['Cyrus'])
  expect(await names('show=banned')).toEqual(['Cyrus'])
  expect(await names('show=imported')).toEqual(['Bo_%'])
  expect(await names('show=named&sort=rating')).toEqual(['Ada', 'Bo_%'])
  expect(await names('show=nonsense&sort=level&page=-1')).toEqual(['Ada', 'Bo_%', 'Cyrus'])
  expect((await get('players?q=ada')).rows[0]).toMatchObject({ level: 3, won: 2, guest: false, ban: null, imported: null })
})

test('a player is shown with both sides of their ranked duels', async () => {
  const b = await get(`players/${bo}`)
  expect(b.ranked).toEqual({ duels: 1, wins: 0, perfects: 0.25, parries: 0, left: 0 })
  expect(b.ratings.map((r: any) => r.rating)).toEqual([1100])
  expect((await get(`players/${ada}`)).ranked).toEqual({ duels: 2, wins: 0.5, perfects: 0.5, parries: 2, left: 1 })
  expect((await get(`players/${ada}`)).ratings.map((r: any) => r.rating)).toEqual([1200, 1190])
  expect((await call('GET', '/api/admin/players/999')).status).toBe(404)
  expect((await call('GET', '/api/admin/players/1e3')).status).toBe(404)
})

test('duels of one player are seen from their side', async () => {
  const d = await get(`duels?player=${bo}&outcome=lose`)
  expect(d.total).toBe(1)
  expect(d.rows[0]).toMatchObject({ player: { id: bo, name: 'Bo_%' }, foe: { id: ada, name: 'Ada' }, outcome: 'lose', rating: { before: 1120, after: 1100 } })
  expect((await get('duels')).total).toBe(5)
  expect((await get('duels?mode=story&outcome=win')).rows[0].foe).toEqual({ id: null, name: 'Isaura Nine' })
  expect((await get('duels?mode=x&outcome=y&player=z&page=q')).total).toBe(5)
})

test('battles and spells are counted from what was won and fought', async () => {
  const [first, second, third] = await get('battles')
  expect(first).toMatchObject({ battle: 'prologue', name: 'Isaura Nine', reached: 3, won: 1, tries: 2, wins: 1, left: 1, seconds: 40 })
  expect([second.reached, second.won, third.reached, third.won]).toEqual([1, 1, 1, 0])
  const spells = await get('spells')
  expect(spells.find((s: any) => s.spell === 'ember')).toEqual({ spell: 'ember', name: 'Ember', duels: 2, wins: 1, casts: 5 })
  expect(spells.find((s: any) => s.spell === 'wisp')).toMatchObject({ duels: 0, wins: 0, casts: 0 })
})

test('every change is made and written into the log', async () => {
  const post = (path: string, body: object = {}) => call('POST', `/api/admin/players/${bo}/${path}`, body)
  for (const [path, body] of [['ban', { days: 0, reason: 'x' }], ['ban', { reason: 'x' }], ['ban', { days: 1, reason: ' ' }], ['ban', { days: 1, reason: 'x'.repeat(201) }],
    ['rating', { rating: 999 }], ['rating', { rating: 1000.5 }], ['ink', { ink: -1 }], ['ink', { ink: '5' }], ['name', { name: 'Rude' }]] as const) {
    expect((await post(path, body)).status).toBe(400)
  }
  expect((await get('log')).total).toBe(0)
  expect((await post('ban', { days: 7, reason: 'insulting name' })).body.ban.reason).toBe('insulting name')
  expect((await post('ban', { days: null, reason: 'again' })).body.ban).toEqual({ until: null, reason: 'again' })
  expect((await post('unban')).body.ban).toBeNull()
  await post('name', { name: 'Bodo' })
  expect((await post('rating', { rating: 1000 })).body.rating).toBe(1000)
  const after = (await post('ink', { ink: 500 })).body
  expect(after.progress).toMatchObject({ ink: 500, rating: 1000, name: 'Bodo' })
  expect((await post('recovery')).body).toEqual({ recovery: 'CODE-1234' })
  const [row] = await db.query('select name, login, rev, notice from players where id = $1', [bo])
  expect(row).toEqual({ name: 'Bodo', login: 'bo', rev: 3, notice: 'An admin changed your name to Bodo.' })
  const log = await get('log')
  expect(log.rows.map((l: any) => l.detail).reverse()).toEqual(['7 days: insulting name', 'for good: again', 'ban lifted', 'Bo_% → Bodo', '1100 → 1000', '10 → 500', 'new recovery code'])
  expect(JSON.stringify(log)).not.toContain('CODE')
  expect((await call('POST', '/api/admin/players/999/unban', {})).status).toBe(404)
})

test('a deleted player leaves no name behind', async () => {
  await db.query(`update duels set terms = '{"me":{"name":"Bodo"}}' where player = $1`, [bo])
  expect((await call('DELETE', `/api/admin/players/${bo}`)).status).toBe(200)
  const log = await get('log')
  expect(log.rows[0]).toMatchObject({ action: 'delete', detail: '', player: { id: null, name: `Deleted player #${bo}` } })
  expect(JSON.stringify([log, await get('duels'), await db.query('select * from admin_log'), await db.query('select terms from duels')])).not.toContain('Bo')
  expect((await get(`duels?player=${ada}&outcome=win&mode=ranked`)).rows[0].foe).toEqual({ id: null, name: 'Deleted player' })
  expect((await call('DELETE', `/api/admin/players/${bo}`)).status).toBe(404)
  await forget(db.query, ada)
})

test('pages do not overlap, even when everything else is equal', async () => {
  await db.query(`insert into players (name, progress, joined, seen) select 'Twin', '{}', $1::timestamptz, $1::timestamptz from generate_series(1, 120)`, [at(-3)])
  for (const sort of ['seen', 'new', 'rating', 'level', 'duels', 'name']) {
    const ids: number[] = []
    for (let page = 0; page < 3; page++) ids.push(...(await get(`players?sort=${sort}&page=${page}`)).rows.map((r: any) => r.id))
    expect(new Set(ids).size).toBe(122)
    expect(ids).toHaveLength(122)
  }
})
