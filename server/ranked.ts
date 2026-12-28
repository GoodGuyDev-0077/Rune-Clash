// Ranked duels and the leaderboard. The server runs every duel again from its moves, so nobody can just say that they won.
import type { Accounts } from './accounts.ts'
import type { Db } from './db.ts'
import type { Routes } from './http.ts'

export interface Ranked {
  routes: Routes
}

export function ranked(_db: Db, _people: Accounts): Ranked {
  throw new Error('Not built yet')
}
