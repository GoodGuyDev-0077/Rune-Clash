// Everything the server does, in one piece. Vite runs it for development, server/start.ts on the host, and the tests by themselves.
import type { Server } from 'node:http'
import { accounts } from './accounts.ts'
import { admin } from './admin.ts'
import type { Db } from './db.ts'
import { answerer, Refusal } from './http.ts'
import { ranked } from './ranked.ts'
import { relay } from './relay.ts'

/** Without a database friends can still duel. Everything else is refused. */
const none: Db = {
  query: () => Promise.reject(new Refusal('off', 'Accounts and ranks are closed right now.')),
  together: () => Promise.reject(new Refusal('off', 'Accounts and ranks are closed right now.')),
  close: async () => {},
}

/** Guests who haven't come back for a year have lost their browser's half of the account. public/privacy.html promises this. */
const TIDY = `with gone as (
  delete from players where login is null and portal_id is null and banned_until is null and seen < now() - interval '1 year' returning id
) update admin_log set player_name = '', detail = '' where player in (select id from gone)`

export function app(db: Db | null, { adminKey, gameId }: { adminKey?: string; gameId?: string } = {}) {
  const people = accounts(db ?? none, { gameId })
  const ladder = ranked(db ?? none, people)
  let line: ReturnType<typeof relay> | null = null
  return {
    handle: answerer({ ...people.routes, ...ladder.routes, ...admin(db ?? none, people, { key: adminKey, online: () => line?.online() ?? { rooms: 0, waiting: 0 } }) }),
    /** Opens the WebSocket side on this server. */
    listen(server: Pick<Server, 'on' | 'address' | 'listenerCount'>) {
      if (db) setTimeout(() => db.query(TIDY).catch((error: Error) => console.error('tidy:', error.message)), 60_000).unref()
      return line = relay(server, ladder)
    },
  }
}
