// Players and how they prove who they are. The requests are described in src/wire.ts.
import type { Me } from '../src/wire.ts'
import type { Db } from './db.ts'
import type { Routes } from './http.ts'

export interface Accounts {
  routes: Routes
  /** The id of whoever holds this token. Refuses with 'signedOut'. */
  who(token: string | null): Promise<number>
  /** Everything about a player, as they see it. Refuses with 'missing'. */
  me(id: number): Promise<Me>
  /** They have played today. */
  played(id: number): Promise<void>
  /** A new recovery code. The old one is no longer good. Refuses for a guest, or for somebody from a portal. */
  newRecovery(id: number): Promise<string>
  /** The name as it will be shown. Refuses with 'invalid' when it is no name or a rude one, and with 'taken' when somebody else has it. */
  freeName(name: unknown, id: number | null): Promise<string>
}

/** gameId: the game's id at CrazyGames. Without it nobody can sign in through them. */
export function accounts(_db: Db, _options: { gameId?: string } = {}): Accounts {
  throw new Error('Not built yet')
}
