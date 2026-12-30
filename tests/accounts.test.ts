import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { accounts, type Accounts } from '../server/accounts.ts'
import { testDb } from './arena.ts'
import { answerer } from '../server/http.ts'
import { cleanProgress, newName, validName } from '../src/progress.ts'
import { BATTLES, STARTERS } from '../src/rules/ladder.ts'
import type { DuelReport, Me, Session } from '../src/wire.ts'

const GAME = '20267'
const HTML = '<img src=x onerror=alert(1)>', SQL = `'; drop table players; --`
const UGLY = [undefined, null, 7, 1e300, true, '', ' ', HTML, SQL, 'nul\0', 'x'.repeat(5000), [], ['a'], {}, { a: 1 }]

const db = testDb()
const theirs = await generateKeyPair('RS256'), legacy = await generateKeyPair('RS256'), foreign = await generateKeyPair('RS256')
const crazyKeys = createLocalJWKSet({ keys: await Promise.all([{ kid: 'ingame-auth', key: theirs }, { kid: 'ingame-auth-legacy', key: legacy }]
  .map(async ({ kid, key }) => ({ ...await exportJWK(key.publicKey), kid, alg: 'RS256', use: 'sig' }))) })
let people: Accounts, server: Server, addresses = 0

/** An address nobody has tried anything from. */
const fresh = () => `10.1.${addresses >> 8}.${addresses++ & 255}`

async function serve(built: Accounts) {
  const handle = answerer(built.routes)
  const up = createServer((request, response) => handle(request, response, () => response.end()))
  up.keepAliveTimeout = 120_000
  await new Promise<void>((done) => up.listen(0, '127.0.0.1', done))
  return up
}
async function call<T = any>(method: string, path: string, body?: unknown, token?: string | null, ip = fresh(), to = server): Promise<{ status: number; body: T }> {
  const response = await fetch(`http://127.0.0.1:${(to.address() as AddressInfo).port}${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'cf-connecting-ip': ip, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  })
  return { status: response.status, body: await response.json() as T }
}
const guest = async (progress: object = {}): Promise<Session> => (await call('POST', '/api/guest', { progress: { ...cleanProgress(null), ...progress }, site: 'site' })).body
const PASSWORD = 'correct horse'
async function member(name: string, progress: object = {}) {
  const { token } = await guest(progress)
  const { status, body } = await call<{ me: Me; recovery: string }>('POST', '/api/signup', { name, password: PASSWORD }, token)
  expect(status, JSON.stringify(body)).toBe(200)
  return { token, ...body }
}
const code = (answer: { body: any }) => answer.body.error

beforeAll(async () => {
  await db.query('select 1')
  people = accounts(db, { gameId: GAME, crazyKeys })
  server = await serve(people)
}, 60_000)
afterAll(async () => {
  server.closeAllConnections()
  server.close()
  await db.close()
})

test('a guest gets an account at once, and the database keeps no token', async () => {
  const { token, me } = await guest({ name: 'Hazel Thistle', xp: 40, ink: 7 })
  expect(me).toEqual({
    id: expect.any(Number), name: 'Hazel Thistle', guest: true, portal: false, rating: 1000, place: null, rev: 1,
    progress: expect.objectContaining({ name: 'Hazel Thistle', xp: 40, ink: 7, rating: 1000 }), ban: null, notice: null,
  })
  expect(token).toMatch(/^[\w-]{43}$/)
  expect((await call('GET', '/api/me', undefined, token)).body).toEqual(me)
  const [kept] = await db.query('select * from sessions where player = $1', [me.id])
  expect(kept.hash).toMatch(/^[\da-f]{64}$/)
  expect(JSON.stringify(kept)).not.toContain(token)
})

test('a name typed into the save is not brought along', async () => {
  for (const name of ['Admin', 'fuck you', 'Fuck You', 'Runeclash Team', HTML, SQL]) {
    const { me } = await guest({ name })
    expect(me.name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/)
    expect(me.name).not.toBe(name)
  }
})

test('the rating of an old save is brought over and marked, until the end of January', async () => {
  // Not over HTTP: Node's own timers there don't like a clock that jumps by a month.
  const join = async (progress: object) => await people.routes['POST /api/guest']({
    body: { progress: { ...cleanProgress(null), ...progress }, site: 'site' }, query: new URLSearchParams(), params: {}, token: null, ip: fresh() }) as Session
  const importedOf = async (id: number) => (await db.query('select imported, rating from players where id = $1', [id]))[0]
  try {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-31T23:59:00Z') })
    const before = await join({ rating: 1400 })
    expect(before.me.rating).toBe(1400)
    expect(await importedOf(before.me.id)).toEqual({ imported: 1400, rating: 1400 })
    expect(await importedOf((await join({})).me.id)).toEqual({ imported: null, rating: 1000 })
    vi.setSystemTime(Date.parse('2027-02-01T00:01:00Z'))
    const after = await join({ rating: 1400 })
    expect([after.me.rating, after.me.progress.rating]).toEqual([1000, 1000])
    expect(await importedOf(after.me.id)).toEqual({ imported: null, rating: 1000 })
  } finally {
    vi.useRealTimers()
  }
})

test('a guest signs up, and signs in elsewhere with the name in any case', async () => {
  const { token, me, recovery } = await member('Mage.One', { xp: 90 })
  expect(me).toMatchObject({ name: 'Mage.One', guest: false, portal: false, progress: { name: 'Mage.One', xp: 90 } })
  expect(recovery).toMatch(/^([A-HJ-NP-Z2-9]{5}-){3}[A-HJ-NP-Z2-9]{5}$/)
  expect((await call('GET', '/api/me', undefined, token)).body.id).toBe(me.id)
  const there = await call<Session>('POST', '/api/login', { name: ' mage.ONE ', password: PASSWORD })
  expect(there.body.me).toEqual(me)
  expect(there.body.token).not.toBe(token)
  const [kept] = await db.query('select * from players where id = $1', [me.id])
  expect(kept.password).toMatch(/^scrypt\$32768\$8\$3\$/)
  expect(JSON.stringify(kept)).not.toContain(PASSWORD)
  expect(JSON.stringify(kept)).not.toContain(recovery)
  expect(code(await call('POST', '/api/signup', { name: 'Mage.Two', password: PASSWORD }, token))).toBe('invalid')
})

test('a wrong password and an unknown name get the same answer, after the same work', async () => {
  await member('Known Mage')
  const time = async (name: string) => {
    const start = performance.now()
    const answer = await call('POST', '/api/login', { name, password: 'wrong password' })
    return { answer, took: performance.now() - start }
  }
  const known = [await time('Known Mage'), await time('Known Mage'), await time('Known Mage')]
  const unknown = [await time('Unknown Mage'), await time('Unknown Mage'), await time('not/a name')]
  for (const { answer } of [...known, ...unknown]) expect(answer).toEqual({ status: 401, body: { error: 'wrong', message: expect.any(String) } })
  expect(new Set([...known, ...unknown].map((t) => t.answer.body.message)).size).toBe(1)
  // Generous, for a busy computer: without the work an unknown name takes a few milliseconds.
  expect(Math.min(...unknown.map((t) => t.took))).toBeGreaterThan(Math.min(...known.map((t) => t.took)) * 0.4)
})

test('two who want one name at the same moment: one gets it', async () => {
  const both = [await guest(), await guest()]
  const answers = await Promise.all(both.map((g, i) => call('POST', '/api/signup', { name: i ? 'racer' : 'RACER', password: PASSWORD }, g.token)))
  expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
  expect(code(answers.find((a) => a.status === 409)!)).toBe('taken')
  const late = await guest()
  expect(code(await call('POST', '/api/signup', { name: 'Racer', password: PASSWORD }, late.token))).toBe('taken')
  expect((await call('GET', '/api/me', undefined, late.token)).body.guest).toBe(true)
})

test('a renamed player keeps the name they sign in with, and nobody else can have it', async () => {
  const { me } = await member('Old Self')
  await db.query('update players set name = $2 where id = $1', [me.id, 'New Self'])
  expect((await call('POST', '/api/login', { name: 'Old Self', password: PASSWORD })).body.me.name).toBe('New Self')
  await expect(people.freeName('old self', null)).rejects.toMatchObject({ code: 'taken' })
  await expect(people.freeName('new self', null)).rejects.toMatchObject({ code: 'taken' })
  expect(await people.freeName(' old self ', me.id)).toBe('old self')
})

test('names are short, plain and decent', async () => {
  const good = ['Scunthorpe', 'Cassandra', 'Dickens', 'Charles Dickens', 'Abe', 'x'.repeat(16), 'Player.One_2', 'a_b', '007', 'Mass Effect', 'Finch Inkwell', 'Ian Allen',
    'Badminton Pro', 'Ecosystem', 'Modest Mage', 'Peacock', 'Raccoon', 'Miss Hitch', 'Titania', 'Essex Mage']
  for (const name of good) expect(await people.freeName(name, null)).toBe(name)
  const shape = ['ab', 'x'.repeat(17), 'two  spaces', '_abc', 'abc.', 'naïve', 'a-b-c', 'a\nb', '<b>', 'a\0b', ...UGLY.filter((x) => typeof x !== 'number' || x !== 7)]
  const rude = ['fuck', 'FUCK you', 'f u c k', 'f.u.c.k', 'F_u_C_k', 'f__u__c__k', 'f uck', 'fuc k', 'fuuuck', 'sh1t', '5h1t', 'n1gg3r', 'n i g g e r', 'n.1.g.g.3.r', 'ni gg er', 'nig ger',
    'f4ggot', 'f a g', 'c u n t', 'my f u c k', 'the r a p e', 'big a s s', 'H1tler', 'nazi mage']
  const staff = ['admin', 'Admin 2', 'The Admin', '4dm1n', 'A d m i n', 'adm_in', 'Moderator', 'm0derat0r', 'mod', 'Runeclash', 'Rune Clash', 'RuneC1ash', 'Official Mage', 'officia1', 'System', 'sys.tem', 'System Message', 'Staff']
  for (const name of [...shape, ...rude, ...staff]) await expect(people.freeName(name, null), String(name)).rejects.toMatchObject({ code: 'invalid' })
})

test('hardly any made-up name is refused as rude', async () => {
  const names = Array.from({ length: 300 }, newName).filter((name) => name.length <= 16)
  for (const name of names) await expect(people.freeName(name, null)).resolves.toBe(name)
})

test('a recovery code sets a new password once, and signs everybody else out', async () => {
  const { token, me, recovery } = await member('Forgetful')
  expect(code(await call('POST', '/api/recover', { name: 'Forgetful', recovery: 'AAAAA-AAAAA-AAAAA-AAAAA', password: 'new password' }))).toBe('wrong')
  expect(code(await call('POST', '/api/recover', { name: 'Nobody Here', recovery, password: 'new password' }))).toBe('wrong')
  const typed = recovery.toLowerCase().replaceAll('-', '')
  const twice = await Promise.all([1, 2].map(() => call('POST', '/api/recover', { name: 'forgetful', recovery: typed, password: 'new password' })))
  expect(twice.map((t) => t.status).sort()).toEqual([200, 401])
  const { body } = twice.find((t) => t.status === 200)!
  expect(body).toMatchObject({ token: expect.any(String), me: { id: me.id }, recovery: expect.any(String) })
  expect(body.recovery).not.toBe(recovery)
  expect(code(await call('GET', '/api/me', undefined, token))).toBe('signedOut')
  expect((await call('GET', '/api/me', undefined, body.token)).status).toBe(200)
  expect(code(await call('POST', '/api/login', { name: 'Forgetful', password: PASSWORD }))).toBe('wrong')
  expect((await call('POST', '/api/login', { name: 'Forgetful', password: 'new password' })).status).toBe(200)
  const newest = await people.newRecovery(me.id)
  expect(code(await call('POST', '/api/recover', { name: 'Forgetful', recovery: body.recovery, password: PASSWORD }))).toBe('wrong')
  expect((await call('POST', '/api/recover', { name: 'Forgetful', recovery: newest, password: PASSWORD })).status).toBe(200)
  await expect(people.newRecovery((await guest()).me.id)).rejects.toMatchObject({ code: 'invalid' })
  await expect(people.newRecovery(999_999)).rejects.toMatchObject({ code: 'missing' })
})

test('a session ends with signing out, and after 180 days without use', async () => {
  const { token, me } = await guest()
  const unused = (days: number) => db.query('update sessions set used = now() - make_interval(days => $2) where player = $1', [me.id, days])
  await unused(179)
  expect((await call('GET', '/api/me', undefined, token)).status).toBe(200)
  expect((await db.query(`select used > now() - interval '1 minute' as moved from sessions where player = $1`, [me.id]))[0].moved).toBe(true)
  await db.query(`update sessions set used = now() - interval '50 minutes' where player = $1`, [me.id])
  await call('GET', '/api/me', undefined, token)
  expect((await db.query(`select used > now() - interval '1 minute' as moved from sessions where player = $1`, [me.id]))[0].moved).toBe(false)
  await unused(181)
  expect(code(await call('GET', '/api/me', undefined, token))).toBe('signedOut')
  // The first session after a start sweeps the old ones out.
  const other = await serve(accounts(db))
  await call('POST', '/api/guest', { progress: cleanProgress(null), site: 'site' }, null, fresh(), other)
  other.closeAllConnections()
  other.close()
  expect(await db.query('select 1 from sessions where player = $1', [me.id])).toEqual([])

  const next = await guest()
  expect((await call('POST', '/api/logout', undefined, next.token)).body).toEqual({})
  expect(code(await call('GET', '/api/me', undefined, next.token))).toBe('signedOut')
  for (const wrong of [null, 'x', SQL]) expect(code(await call('GET', '/api/me', undefined, wrong))).toBe('signedOut')
})

test('a save counts only when it is based on the newest one, and never takes experience away', async () => {
  const { token, me } = await guest({ xp: 50 })
  const save = (rev: unknown, progress: unknown) => call('PUT', '/api/me/progress', { rev, progress }, token)
  expect(await save(1, { ...me.progress, xp: 60, ink: 5, name: 'Typed In', rating: 9999 })).toEqual({ status: 200, body: { rev: 2 } })
  const now = (await call<Me>('GET', '/api/me', undefined, token)).body
  expect(now).toMatchObject({ name: me.name, rating: 1000, rev: 2, progress: { xp: 60, ink: 5, name: me.name, rating: 1000 } })
  expect(await save(1, { ...me.progress, xp: 70 })).toEqual({ status: 409, body: { error: 'behind', message: expect.any(String), me: now } })
  expect(await save(2, { ...me.progress, xp: 59 })).toMatchObject({ status: 409, body: { error: 'behind', me: now } })
  const both = await Promise.all([save(2, { ...me.progress, xp: 61 }), save(2, { ...me.progress, xp: 62 })])
  expect(both.map((b) => b.status).sort()).toEqual([200, 409])
  for (const rev of UGLY.filter((x) => x !== 7)) expect(code(await save(rev, me.progress))).toBe('invalid')
  for (const rev of [-1, 7, 2 ** 40]) expect(code(await save(rev, { ...me.progress, xp: 99 }))).toBe('behind')
  for (const progress of UGLY.filter((x) => typeof x !== 'object' || x === null || Array.isArray(x))) expect(code(await save(3, progress))).toBe('invalid')
})

test('playing is noted once a day', async () => {
  const { token, me } = await guest({ xp: 1 })
  const days = () => db.query('select day from active where player = $1', [me.id])
  expect(await days()).toEqual([])
  await db.query(`update players set seen = now() - interval '2 days' where id = $1`, [me.id])
  await call('PUT', '/api/me/progress', { rev: 1, progress: me.progress }, token)
  await people.played(me.id)
  expect(await days()).toEqual([{ day: new Date().toISOString().slice(0, 10) }])
  expect((await db.query(`select seen > now() - interval '1 minute' as now from players where id = $1`, [me.id]))[0].now).toBe(true)
  await expect(people.played(999_999)).resolves.toBeUndefined()
})

test('a place on the board is for those who have dueled and are not banned', async () => {
  await db.query('update players set duels = 0')
  const ids = [] as number[]
  for (const rating of [1200, 1300, 1200, 1500]) {
    const { me } = await guest()
    await db.query('update players set duels = 1, rating = $2 where id = $1', [me.id, rating])
    ids.push(me.id)
  }
  const places = () => Promise.all(ids.map(async (id) => (await people.me(id)).place))
  expect(await places()).toEqual([3, 2, 4, 1])
  await db.query(`update players set banned_until = '9999-12-31T00:00:00Z' where id = $1`, [ids[3]])
  expect(await places()).toEqual([2, 1, 3, null])
  await db.query(`update players set banned_until = now() - interval '1 day' where id = $1`, [ids[3]])
  await db.query('update players set duels = 0 where id = $1', [ids[1]])
  expect(await places()).toEqual([2, null, 3, 1])
  await expect(people.me(999_999)).rejects.toMatchObject({ code: 'missing' })
})

test('a banned player can still sign in, save, read why, and leave', async () => {
  const { me } = await member('Banned Mage')
  await db.query(`update players set banned_until = '9999-12-31T00:00:00Z', ban_reason = 'Cheating' where id = $1`, [me.id])
  const { token, me: mine } = (await call<Session>('POST', '/api/login', { name: 'Banned Mage', password: PASSWORD })).body
  expect(mine.ban).toEqual({ until: null, reason: 'Cheating' })
  await db.query(`update players set banned_until = '2090-01-01T00:00:00Z' where id = $1`, [me.id])
  expect((await call('GET', '/api/me', undefined, token)).body.ban.until).toBe('2090-01-01T00:00:00.000Z')
  expect((await call('PUT', '/api/me/progress', { rev: mine.rev, progress: mine.progress }, token)).status).toBe(200)
  expect((await call('DELETE', '/api/me', { password: PASSWORD }, token)).status).toBe(200)
})

test('a notice is told once', async () => {
  const { token, me } = await guest()
  await db.query('update players set notice = $2 where id = $1', [me.id, HTML])
  expect((await call('GET', '/api/me', undefined, token)).body.notice).toBe(HTML)
  expect((await call('GET', '/api/me', undefined, token)).body.notice).toBeNull()
})

const report = (more: object = {}): DuelReport => ({
  key: crypto.randomUUID(), mode: 'story', battle: BATTLES[0].id, hard: false, outcome: 'win', seconds: 60, parries: 2, perfects: 3, level: 4, book: STARTERS, health: 55,
  at: new Date(Date.now() - 5000).toISOString(), ...more,
})

test('a deleted player is gone, and their duels stay without them', async () => {
  const { token, me } = await member('Leaving Mage')
  await call('POST', '/api/duels', { duels: [report()] }, token)
  await db.query(`insert into admin_log (action, player, player_name, detail) values ('rename', $1, 'Leaving Mage', 'was Leaving Mage')`, [me.id])
  expect(code(await call('DELETE', '/api/me', undefined, token))).toBe('invalid')
  expect(code(await call('DELETE', '/api/me', { password: 'wrong password' }, token))).toBe('wrong')
  expect(await call('DELETE', '/api/me', { password: PASSWORD }, token)).toEqual({ status: 200, body: {} })
  expect(code(await call('GET', '/api/me', undefined, token))).toBe('signedOut')
  expect(await db.query('select 1 from players where id = $1', [me.id])).toEqual([])
  expect(await db.query('select player_name, detail from admin_log where player = $1', [me.id])).toEqual([{ player_name: '', detail: '' }])
  expect((await db.query('select 1 from duels where player is null')).length).toBe(1)
  const { token: other } = await guest()
  expect((await call('DELETE', '/api/me', undefined, other)).status).toBe(200)
  await member('Leaving Mage') // the name is free again
})

test('a duel that is reported twice counts once', async () => {
  const { token, me } = await guest()
  const two = BATTLES.find((b) => b.foes.length === 2 && b.foes[0].name !== b.foes[1].name)
  const duels = [report({ battle: two?.id ?? BATTLES[0].id, hard: true }), report({ mode: 'friend', battle: 'nowhere', hard: true, outcome: null })]
  for (let i = 0; i < 2; i++) expect(await call('POST', '/api/duels', { duels: [...duels, duels[0]] }, token)).toEqual({ status: 200, body: {} })
  const rows = await db.query('select * from duels where player = $1 order by id', [me.id])
  expect(rows).toMatchObject([
    { mode: 'story', battle: duels[0].battle, hard: true, site: 'site', ended: 'done', outcome: 'win', seconds: 60, parries: 2, perfects: 3, level: 4, book: STARTERS, health: 55, bot: false },
    { mode: 'friend', battle: null, hard: false, ended: 'left', outcome: null, foe_name: '' },
  ])
  expect(rows.length).toBe(2)
  for (const foe of (two ?? BATTLES[0]).foes) expect(rows[0].foe_name).toContain(foe.name)
  expect(rows[0].at.getTime()).toBe(Date.parse(duels[0].at) - 60_000)
  expect(await db.query('select 1 from active where player = $1', [me.id])).toHaveLength(1)
})

test('what a report claims is bent into shape or left out', async () => {
  const { token, me } = await guest()
  const send = (duels: unknown) => call('POST', '/api/duels', { duels }, token)
  const wild = report({ seconds: 1e9, level: 99, health: -4, parries: 1e12, perfects: 1.6, book: ['nonsense', SQL, 7, ...STARTERS, ...STARTERS], at: '2099-01-01T00:00:00Z' })
  const old = report({ seconds: 0, level: 0, health: 400, at: '2001-01-01T00:00:00Z' })
  expect((await send([wild, old])).status).toBe(200)
  const [a, b] = await db.query('select * from duels where player = $1 order by id', [me.id])
  expect(a).toMatchObject({ seconds: 3600, level: 30, health: 0, parries: 1000, perfects: 2, book: STARTERS })
  expect(a.at.getTime()).toBeLessThanOrEqual(Date.now() - 3_600_000)
  expect(b).toMatchObject({ level: 1, health: 100 })
  expect(b.at.getTime()).toBeGreaterThan(Date.now() - 31 * 86_400_000)

  const wrong: unknown[] = [...UGLY]
  for (const field of ['key', 'mode', 'seconds', 'parries', 'perfects', 'level', 'health', 'at', 'book', 'hard', 'outcome', 'battle']) {
    for (const x of [undefined, HTML, SQL, 'nul\0', {}]) wrong.push(report({ [field]: x }))
  }
  wrong.push(report({ mode: 'ranked' }))
  for (let i = 0; i < wrong.length; i += 50) expect(await send(wrong.slice(i, i + 50))).toEqual({ status: 200, body: {} })
  expect(await db.query('select 1 from duels where player = $1', [me.id])).toHaveLength(2)
  for (const duels of UGLY.filter((x) => !Array.isArray(x))) expect(code(await send(duels))).toBe('invalid')
  expect(code(await send(Array.from({ length: 51 }, () => report())))).toBe('invalid')
  expect(code(await call('POST', '/api/duels', { duels: [report()] }))).toBe('signedOut')
})

test('the wrong type anywhere is refused, never a crash', async () => {
  const { token } = await guest()
  for (const x of UGLY) {
    const answers = await Promise.all([
      call('POST', '/api/guest', { progress: x, site: x }),
      call('POST', '/api/guest', { progress: cleanProgress(null), site: x }),
      call('POST', '/api/signup', { name: x, password: PASSWORD }, token),
      call('POST', '/api/signup', { name: 'Fine Name', password: typeof x === 'string' ? x.slice(0, 7) : x }, token),
      call('POST', '/api/login', { name: x, password: typeof x === 'string' ? x.slice(0, 7) : x }),
      call('POST', '/api/recover', { name: x, recovery: x, password: PASSWORD }),
      call('POST', '/api/recover', { name: 'Fine Name', recovery: x, password: PASSWORD }),
      call('POST', '/api/portal', { token: x, progress: x }),
    ])
    for (const answer of answers) expect([400, 401], JSON.stringify([x, answer.body])).toContain(answer.status)
  }
  const names = await Promise.all([null, 7, SQL, 'nul\0', { a: 1 }].map((name) => call('POST', '/api/login', { name, password: PASSWORD })))
  expect(names.map(code)).toEqual(Array(5).fill('wrong'))
  // Any characters are fine in a password.
  const odd = `${SQL}${HTML} \0 日本語`
  expect((await call('POST', '/api/signup', { name: 'Odd Password', password: odd }, token)).status).toBe(200)
  expect((await call('POST', '/api/login', { name: 'Odd Password', password: odd })).status).toBe(200)
  // Garbage inside a save is cleaned.
  const { me } = await guest({ known: SQL, equipped: [HTML], hard: 7, points: null, spells: { [HTML]: 3 }, winDay: HTML, xp: SQL })
  expect(JSON.stringify(me)).not.toMatch(/drop table|<img/)
})

test('too many tries are refused, by address and by name', async () => {
  const tries = async (count: number, ask: () => Promise<{ status: number }>) => {
    return (await Promise.all(Array.from({ length: count }, ask))).map((answer) => answer.status).sort()
  }
  const ip = fresh()
  expect(await tries(21, () => call('POST', '/api/guest', { progress: cleanProgress(null), site: 'site' }, null, ip))).toEqual([...Array(20).fill(200), 429])
  expect((await tries(6, () => call('POST', '/api/recover', { name: 'Tried', recovery: 'x', password: PASSWORD }, null, ip)))).toEqual([...Array(5).fill(401), 429])
  // One address alone runs out before the name does, so its owner still gets in from elsewhere.
  await member('Tried')
  expect(await tries(11, () => call('POST', '/api/login', { name: 'Tried', password: 'wrong password' }, null, ip))).toEqual([...Array(10).fill(401), 429])
  expect((await call('POST', '/api/login', { name: 'Tried', password: PASSWORD })).status).toBe(200)
  // From many addresses: the name itself is closed for a while.
  expect(await tries(10, () => call('POST', '/api/login', { name: 'tried', password: 'wrong password' }))).toEqual([...Array(9).fill(401), 429])
  expect(code(await call('POST', '/api/login', { name: 'TRIED', password: PASSWORD }))).toBe('often')
  try {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 + 1000 })
    expect((await call('POST', '/api/login', { name: 'Tried', password: PASSWORD })).status).toBe(200)
  } finally {
    vi.useRealTimers()
  }
  // Looking for a free name costs no tries, signing up does.
  const { token } = await guest()
  expect(await tries(12, () => call('POST', '/api/signup', { name: 'Tried', password: PASSWORD }, token, ip))).toEqual(Array(12).fill(409))
})

test('only a few passwords are worked out at a time', async () => {
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => call('POST', '/api/login', { name: `Crowd ${i}`, password: PASSWORD })))
  const count = (status: number) => answers.filter((a) => a.status === status).length
  expect([count(401) + count(429), count(401) >= 12, count(429) > 0]).toEqual([20, true, true])
  expect((await call('POST', '/api/login', { name: 'Crowd 1', password: PASSWORD })).status).toBe(401) // and the queue is empty again
})

const vouch = (claims: JWTPayload, { key = theirs.privateKey, ends = '1h', kid = 'ingame-auth' }: { key?: CryptoKey; ends?: string; kid?: string | null } = {}) =>
  new SignJWT({ gameId: GAME, ...claims }).setProtectedHeader({ alg: 'RS256', ...(kid && { kid }) }).setIssuedAt().setExpirationTime(ends).sign(key)
const portal = async (token: unknown, progress: object = {}, guestToken?: string) => call<Session>('POST', '/api/portal', { token, progress: { ...cleanProgress(null), ...progress } }, guestToken)

test('CrazyGames vouches for a player: the first time with an account, then with the same one', async () => {
  const first = await portal(await vouch({ userId: 'UOuZ1', username: 'RustyCake.ZU9H' }), { xp: 30 })
  expect(first.body.me).toMatchObject({ name: 'RustyCake.ZU9H', guest: false, portal: true, progress: { xp: 30, name: 'RustyCake.ZU9H' } })
  const again = await portal(await vouch({ userId: 'UOuZ1', username: 'RustyCake.ZU9H' }))
  expect(again.body.me).toEqual(first.body.me)
  expect((await db.query('select site, portal_id, login, password from players where id = $1', [first.body.me.id]))[0])
    .toEqual({ site: 'crazygames', portal_id: 'crazygames:UOuZ1', login: null, password: null })
  expect(code(await call('POST', '/api/signup', { name: 'With Password', password: PASSWORD }, first.body.token))).toBe('invalid')
  await expect(people.newRecovery(first.body.me.id)).rejects.toMatchObject({ code: 'invalid' })
  expect((await call('DELETE', '/api/me', undefined, first.body.token)).status).toBe(200)

  const token = await vouch({ userId: 'Twice', username: 'Twice.At.Once' })
  const both = await Promise.all([portal(token), portal(token)])
  expect(both[0].body.me.id).toBe(both[1].body.me.id)
})

test('a name from CrazyGames that can’t be used gives way to a made-up one', async () => {
  await member('Taken.Name')
  const names = ['taken.name', 'fuck_you', 'TheAdmin', 'x'.repeat(21), '______', HTML, SQL, undefined, 7]
  for (const [i, username] of names.entries()) {
    const { name } = (await portal(await vouch({ userId: `odd-${i}`, username }))).body.me
    expect(name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ \d{3}$/)
    expect(validName(name)).toBe(name)
  }
  for (const username of ['x'.repeat(20), '_Mage_', 'a__b..c']) expect((await portal(await vouch({ userId: `fine-${username.length}`, username }))).body.me.name).toBe(username)
})

test('a new name at CrazyGames is taken over, but not over one an admin gave', async () => {
  const come = async (username: string) => (await portal(await vouch({ userId: 'Changing', username }))).body.me
  const { id } = await come('First.Name')
  expect(await come('Second.Name')).toMatchObject({ id, name: 'Second.Name' })
  await db.query('update players set name = $2 where id = $1', [id, 'From An Admin'])
  expect((await come('Second.Name')).name).toBe('From An Admin')
  expect((await come('fuck_you')).name).toBe('From An Admin')
  expect((await come('RustyCake.Third')).name).toBe('RustyCake.Third')
  await member('Not Free.x')
  await db.query('update players set name = $1 where login = $2', ['Not.Free', 'Not Free.x'])
  expect((await come('not.free')).name).toBe('RustyCake.Third')
})

test('a guest who signs in at CrazyGames keeps everything', async () => {
  const { token, me } = await guest({ xp: 50, rating: 1300 })
  await db.query(`update players set duels = 4, rating = 1350, banned_until = '9999-12-31T00:00:00Z', ban_reason = 'Cheating' where id = $1`, [me.id])
  const word = await vouch({ userId: 'Was-A-Guest', username: 'Was.A.Guest' })
  const both = await Promise.all([portal(word, { xp: 60, rating: 9999 }, token), portal(word, { xp: 60 }, token)])
  for (const { body } of both) {
    expect(body.me).toMatchObject({ id: me.id, name: 'Was.A.Guest', guest: false, portal: true, rating: 1350, ban: { until: null, reason: 'Cheating' }, progress: { xp: 60, rating: 1350 } })
  }
  expect(await db.query('select imported, duels from players where id = $1', [me.id])).toEqual([{ imported: 1300, duels: 4 }])
  expect((await call('GET', '/api/me', undefined, token)).body.id).toBe(me.id)

  const less = await guest({ xp: 50 })
  expect((await portal(await vouch({ userId: 'Older-Save', username: 'Older.Save' }), { xp: 40 }, less.token)).body.me).toMatchObject({ id: less.me.id, progress: { xp: 50 } })
})

test('a guest whose player has an account already is dropped, unless there is something to remember', async () => {
  const word = await vouch({ userId: 'Has-One', username: 'Has.One' })
  const { id } = (await portal(word, { xp: 5 })).body.me
  const there = async (g: Session) => (await db.query('select 1 from players where id = $1', [g.me.id])).length === 1
  const come = async (g: Session) => {
    expect((await portal(word, { xp: 80 }, g.token)).body.me).toMatchObject({ id, progress: { xp: 5 } })
    return there(g)
  }
  expect(await come(await guest())).toBe(false)
  const dueled = await guest(), banned = await guest(), dueling = await guest()
  await db.query('update players set duels = 1 where id = $1', [dueled.me.id])
  await db.query(`update players set banned_until = '9999-12-31T00:00:00Z' where id = $1`, [banned.me.id])
  await db.query(`insert into duels (mode, player) values ('ranked', $1)`, [dueling.me.id])
  expect([await come(dueled), await come(banned), await come(dueling)]).toEqual([true, true, true])

  // Any other token is as good as none.
  const named = await member('Has Password')
  expect((await portal(word, {}, named.token)).body.me.id).toBe(id)
  expect((await portal(word, {}, 'nonsense')).body.me.id).toBe(id)
  const next = (await portal(await vouch({ userId: 'Shares-Browser', username: 'Shares.Browser' }), {}, named.token)).body.me
  expect(next.id).not.toBe(named.me.id)
  expect((await call('GET', '/api/me', undefined, named.token)).body).toMatchObject({ name: 'Has Password', portal: false })
})

test('nobody gets in with a token that CrazyGames did not make for this game', async () => {
  const claims = { userId: 'Victim', username: 'Victim.Mage' }
  const none = `${btoa('{"alg":"none"}')}.${btoa(JSON.stringify({ ...claims, gameId: GAME, exp: 9e9 }))}.`.replaceAll('=', '')
  const bad = [await vouch({ ...claims, gameId: '1' }), await vouch({ ...claims, gameId: undefined }), await vouch(claims, { key: foreign.privateKey }), await vouch(claims, { ends: '-1h' }), await vouch(claims, { key: legacy.privateKey, kid: 'ingame-auth-legacy' }), await vouch(claims, { kid: null }),
    await vouch({ ...claims, userId: undefined }), await vouch({ ...claims, userId: { a: 1 } as any }), await vouch({ ...claims, userId: 'nul\0' }), none, 'x', 'a.b.c', '']
  for (const token of bad) expect(await portal(token), String(token)).toMatchObject({ status: 401, body: { error: 'wrong' } })
  const [{ n }] = await db.query(`select count(*) n from players where portal_id like '%Victim%'`)
  expect(n).toBe(0)

  const closed = await serve(accounts(db))
  expect(code(await call('POST', '/api/portal', { token: await vouch(claims), progress: {} }, null, fresh(), closed))).toBe('off')
  closed.closeAllConnections()
  closed.close()
  // Their keys can't be had: that is not the player's fault.
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const cut = await serve(accounts(db, { gameId: GAME, crazyKeys: () => Promise.reject(new TypeError('fetch failed')) }))
  expect(await call('POST', '/api/portal', { token: await vouch(claims), progress: {} }, null, fresh(), cut)).toMatchObject({ status: 503, body: { error: 'off' } })
  cut.closeAllConnections()
  cut.close()
  quiet.mockRestore()
})
