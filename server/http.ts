// Finds the answer to a request. Which ones there are is written down in src/wire.ts.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Refused, RefusedCode } from '../src/wire.ts'

/** Bytes. The moves of a long duel with a bot are the most that anybody sends. */
const MAX_BODY = 256 * 1024
const STATUS: Record<RefusedCode, number> = { invalid: 400, taken: 409, wrong: 401, signedOut: 401, banned: 403, behind: 409, often: 429, missing: 404, off: 503 }

/** body: parsed JSON, {} without one, and never trusted. params: what stood in the place of :id. ip: for limit() only. Never keep it. */
export type Ask = { body: any; query: URLSearchParams; params: Record<string, string>; token: string | null; ip: string }
/** 'POST /api/admin/players/:id/ban' and so on. */
export type Routes = Record<string, (ask: Ask) => Promise<object>>

export class Refusal extends Error {
  code: RefusedCode
  more: Partial<Refused>
  constructor(code: RefusedCode, message: string, more: Partial<Refused> = {}) {
    super(message)
    this.code = code
    this.more = more
  }
}

/** Counts tries in memory. The returned function refuses the one after max within seconds. */
export function limiter(max: number, seconds: number) {
  const tries = new Map<string, { count: number; until: number }>()
  return (who: string): void => {
    const now = Date.now()
    if (tries.size > 10_000) for (const [key, t] of tries) if (t.until < now) tries.delete(key)
    const mine = tries.get(who)
    if (!mine || mine.until < now) tries.set(who, { count: 1, until: now + seconds * 1000 })
    else if (++mine.count > max) throw new Refusal('often', `Too many tries. Wait ${Math.ceil((mine.until - now) / 60_000)} min, then try again.`)
  }
}

export function answerer(routes: Routes) {
  const list = Object.entries(routes).map(([key, answer]) => {
    const [method, path] = key.split(' ')
    return { method, parts: path.split('/'), answer }
  })
  const find = (method: string, path: string) => {
    const parts = path.split('/')
    for (const route of list) {
      if (route.method !== method || route.parts.length !== parts.length) continue
      const params: Record<string, string> = {}
      if (route.parts.every((p, i) => (p[0] === ':' ? (params[p.slice(1)] = parts[i]) : p === parts[i]))) return { params, answer: route.answer }
    }
    return null
  }

  /** next: for paths that don't begin with /api/. */
  return async function handle(request: IncomingMessage, response: ServerResponse, next: () => void): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://here')
    if (!url.pathname.startsWith('/api/')) return next()
    // Any page may ask. That is safe: nothing here goes by cookies, so a foreign page has no token to send.
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader('Cache-Control', 'no-store')
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Max-Age': '86400' })
      response.end()
      return
    }
    const send = (status: number, body: object) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    try {
      const found = find(request.method ?? '', url.pathname)
      if (!found) throw new Refusal('missing', 'There is nothing here.')
      send(200, await found.answer({
        body: await read(request), query: url.searchParams, params: found.params,
        token: /^Bearer ([\w.-]{1,200})$/.exec(request.headers.authorization ?? '')?.[1] ?? null,
        // Render stands behind Cloudflare, which writes this header itself. Elsewhere nobody does.
        ip: String(request.headers['cf-connecting-ip'] ?? request.socket.remoteAddress),
      }))
    } catch (error) {
      if (error instanceof Refusal) return send(STATUS[error.code], { error: error.code, message: error.message, ...error.more } satisfies Refused)
      console.error(request.method, url.pathname, error)
      send(503, { error: 'off', message: 'The arena can’t look that up right now. Try again in a moment.' } satisfies Refused)
    }
  }
}

async function read(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request) {
    if ((size += part.length) > MAX_BODY) throw new Refusal('invalid', 'That is too much at once.')
    parts.push(part)
  }
  if (!size) return {}
  try {
    const body: unknown = JSON.parse(Buffer.concat(parts).toString())
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) return body
  } catch {} // the same answer
  throw new Refusal('invalid', 'That is not a request.')
}
