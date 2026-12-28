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

export function app(db: Db | null, { adminKey, gameId }: { adminKey?: string; gameId?: string } = {}) {
  const people = accounts(db ?? none, { gameId })
  const ladder = ranked(db ?? none, people)
  let line: ReturnType<typeof relay> | null = null
  return {
    handle: answerer({ ...people.routes, ...ladder.routes, ...admin(db ?? none, people, { key: adminKey, online: () => line?.online() ?? { rooms: 0, waiting: 0 } }) }),
    /** Opens the WebSocket side on this server. */
    listen(server: Pick<Server, 'on' | 'address' | 'listenerCount'>) {
      return line = relay(server, ladder)
    },
  }
}
