// The mage that steps in when nobody else is looking for a ranked duel. The server makes it, or the game when it can't reach the server.
import { newName } from './progress.ts'
import { powerAt } from './rules/growth.ts'
import { BATTLES } from './rules/ladder.ts'
import type { BotDuel, Side } from './wire.ts'

/** Pages with something of everything, and the looks of living mages. */
const BOOKS = BATTLES.flatMap((b) => b.foes).flatMap((f) => (f.book?.length === 6 ? [f.book] : []))
const LOOKS = BATTLES.filter((b) => b.kind === 'rival').map((b) => b.foes[0].mage)

/** As strong and as well ranked as the player. below: a random whole number from 0 up to but without n. */
export function botDuel(me: Side, below = (n: number) => Math.floor(Math.random() * n)): Omit<BotDuel, 'id'> {
  const book = BOOKS[below(BOOKS.length)]
  return { seed: below(2 ** 31), me, bot: { name: newName(), level: me.level, rating: me.rating, book, power: powerAt(me.level, book), mage: LOOKS[below(LOOKS.length)] } }
}
