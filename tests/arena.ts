// A whole server with an empty database, for tests.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { app } from '../server/app.ts'
import { open, openLocal, type Db } from '../server/db.ts'
import type { Session } from '../src/wire.ts'
import { cleanProgress } from '../src/progress.ts'

export const ADMIN_KEY = 'the key of the arena'

/** An empty database. Set TEST_DATABASE_URL to run the same tests on a real Postgres, one file at a time. Its tables are emptied! */
export function testDb(): Db {
  if (!process.env.TEST_DATABASE_URL) return openLocal()
  const db = open(process.env.TEST_DATABASE_URL)
  const empty = db.query('truncate players, sessions, duels, active, admin_log restart identity')
  return { query: async (...args) => (await empty, db.query(...args)), together: async (work) => (await empty, db.together(work)), close: db.close }
}

export async function startArena(options: { gameId?: string } = {}) {
  const db = testDb()
  const arena = app(db, { adminKey: ADMIN_KEY, ...options })
  const server = createServer((request, response) => arena.handle(request, response, () => response.end('Runeclash')))
  server.keepAliveTimeout = 120_000
  const line = arena.listen(server)
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up))
  const { port } = server.address() as AddressInfo
  /** ip: tries are counted for each. */
  async function call<T = any>(method: string, path: string, body?: object | null, token?: string | null, ip = '10.0.0.1'): Promise<{ status: number; body: T }> {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { 'cf-connecting-ip': ip, ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    })
    return { status: response.status, body: await response.json() as T }
  }
  return {
    db, port, call,
    /** A new guest with this save. */
    async guest(progress: object = {}, ip?: string): Promise<Session> {
      return (await call<Session>('POST', '/api/guest', { progress: { ...cleanProgress(null), ...progress }, site: 'site' }, null, ip)).body
    },
    async close() {
      line.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await db.close()
    },
  }
}
