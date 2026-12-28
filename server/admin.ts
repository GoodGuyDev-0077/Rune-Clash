// What the admin page shows and does. The requests are described in src/wire.ts.
import type { Accounts } from './accounts.ts'
import type { Db } from './db.ts'
import type { Routes } from './http.ts'

/** key: the admin's password. Without one the page stays closed. online: what the relay is doing right now. */
export function admin(_db: Db, _people: Accounts, _options: { key?: string; online: () => { rooms: number; waiting: number } }): Routes {
  throw new Error('Not built yet')
}
