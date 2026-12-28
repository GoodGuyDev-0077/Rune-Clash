// Asks the server. It sleeps when nobody plays, so a question may take a minute and a half, or have to be asked again.
import type { Refused, RefusedCode } from '../wire.ts'

const KEY = 'admin'
const RETRY = 3000
/** One try may ring for this long, and all of them together. */
const PATIENCE = 100_000
const LIMIT = 200_000
/** After this long without an answer the page says why. */
const SLOW = 2500

export class Failure extends Error {
  code: RefusedCode | 'silent'
  constructor(code: Failure['code'], message: string) {
    super(message)
    this.code = code
  }
}

export const session = {
  get token() { return sessionStorage.getItem(KEY) },
  start: (token: string) => sessionStorage.setItem(KEY, token),
  end: () => sessionStorage.removeItem(KEY),
}

/** since: when the oldest unanswered question was asked, or null when nothing is slow. */
export const waiting = { changed(_since: number | null) {} }
const open = new Set<number>()
const tell = () => {
  const oldest = Math.min(...open)
  waiting.changed(Date.now() - oldest >= SLOW ? oldest : null)
}

const pause = (ms: number, over?: AbortSignal) => new Promise<void>((done) => {
  setTimeout(done, ms)
  over?.addEventListener('abort', () => done(), { once: true })
})

/** Questions and signing in are asked until there is an answer. Anything that changes something is sent once: it may have arrived. */
export async function ask<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object, over?: AbortSignal): Promise<T> {
  let began = Date.now()
  while (open.has(began)) began += 0.001 // two in one millisecond
  open.add(began)
  const slow = setTimeout(tell, SLOW)
  try {
    for (;;) {
      const answer = await once<T>(method, path, body, over)
      over?.throwIfAborted()
      if (answer) return answer.body
      if (method !== 'GET' && path !== '/login') throw new Failure('silent', 'The server didn’t answer, so this may or may not have happened. Look at the player again before you repeat it.')
      if (Date.now() - began > LIMIT) throw new Failure('silent', navigator.onLine ? 'The server doesn’t answer. Look at its dashboard on Render, then try again.' : 'You are offline.')
      await pause(RETRY, over)
      over?.throwIfAborted()
    }
  } finally {
    clearTimeout(slow)
    open.delete(began)
    tell()
  }
}

/** null: nobody was there, or only the host's own page for a server that isn't up yet. */
async function once<T>(method: string, path: string, body?: object, over?: AbortSignal): Promise<{ body: T } | null> {
  let status: number, text: string
  try {
    const patience = AbortSignal.timeout(PATIENCE)
    const response = await fetch(`${import.meta.env.VITE_RELAY || location.origin}/api/admin${path}`, {
      method,
      headers: { ...(session.token && { Authorization: `Bearer ${session.token}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: over ? AbortSignal.any([over, patience]) : patience,
    })
    status = response.status
    text = await response.text()
  } catch {
    return null
  }
  let answer: unknown
  try {
    answer = JSON.parse(text)
  } catch {
    if (status >= 500) return null
    throw new Failure('missing', 'The server answered with something this page doesn’t know. It may still run an older version.')
  }
  if (status < 400) return { body: answer as T }
  const { error, message } = answer as Refused
  throw new Failure(error, message)
}
