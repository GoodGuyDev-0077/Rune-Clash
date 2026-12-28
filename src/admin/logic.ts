// What the admin page works out by itself. No page in here, so that tests can run it.
import { upgradeCost } from '../rules/growth.ts'
import { SPELLS } from '../rules/spells.ts'
import type { BattleRow, PlayerDetail, SpellRow } from '../wire.ts'

export const VIEWS = { overview: 'Overview', players: 'Players', leaderboard: 'Leaderboard', duels: 'Duels', story: 'Story', spells: 'Spells', log: 'Log' }
export type View = keyof typeof VIEWS
export type Place = { view: View; id: number | null; query: URLSearchParams }

/** What an address like #players/12 or #duels?mode=ranked shows. */
export function placeOf(hash: string): Place {
  const [, name, id, query] = /^#?([a-z]*)(?:\/(\d{1,15}))?(?:\?(.*))?$/.exec(hash) ?? []
  const view = Object.hasOwn(VIEWS, name ?? '') ? (name as View) : 'overview'
  return { view, id: view === 'players' && id ? Number(id) : null, query: new URLSearchParams(query) }
}
/** The address of a view. What is empty or 0 is what it shows anyway, and stays out. */
export function hashOf(view: View, query: Record<string, string | number> = {}): string {
  const kept = new URLSearchParams(Object.entries(query).filter(([, value]) => value).map(([key, value]) => [key, String(value)]))
  return `#${view}${kept.size ? `?${kept}` : ''}`
}
/** A whole number from the address, from 0. */
export const countIn = (query: URLSearchParams, key: string): number => (/^\d{1,9}$/.test(query.get(key) ?? '') ? Number(query.get(key)) : 0)

/** Where an axis ends: a round number with a round half, not below max. */
export function axisTop(max: number): number {
  for (let ten = 1; ; ten *= 10) for (const n of [2, 4, 6, 10]) if (n * ten >= max) return n * ten
}

export const percent = (share: number): string => `${Math.round(share * 100)}%`

/** More ink than this has no use: every spell at its last level. */
const ALL_UPGRADES = SPELLS.length * [1, 2, 3, 4].reduce((sum, level) => sum + (upgradeCost(level) ?? 0), 0)

/** What the owner may want to look at. Only what was counted: a very good player looks the same as a cheater. */
export function remarks({ ranked, imported, rating, progress }: PlayerDetail): string[] {
  const found: string[] = []
  if (ranked.duels >= 10 && ranked.perfects > 0.9) found.push(`${percent(ranked.perfects)} of the runes were drawn perfectly, over ${ranked.duels} ranked duels. Very few people draw that evenly. A program can.`)
  if (ranked.duels >= 20 && ranked.wins >= 0.9) found.push(`Won ${percent(ranked.wins)} of ${ranked.duels} ranked duels. Opponents are picked to be about as strong, so this is unusual.`)
  if (imported !== null) found.push(`Brought over ${imported}. This rating came from a save in the player’s browser, where it can be edited. Now it is ${rating}.`)
  if (progress.ink > ALL_UPGRADES) found.push(`Has ${progress.ink.toLocaleString('en')} ink. Upgrading every spell to the end costs ${ALL_UPGRADES.toLocaleString('en')}.`)
  return found
}

/** Fewer than this say nothing. */
export const ENOUGH = 20
export type Verdict = 'strong' | 'weak' | 'usual' | 'few' | 'never'
/** average: the share of wins over all books, because duels with bots move it away from a half. */
export function verdictOn({ duels, wins }: SpellRow, average: number): Verdict {
  if (!duels) return 'never'
  if (duels < ENOUGH) return 'few'
  // Further off than chance puts 95 in 100, and far enough to matter.
  const off = wins / duels - average, chance = 1.96 * Math.sqrt((average * (1 - average)) / duels)
  return Math.abs(off) <= Math.max(chance, 0.04) ? 'usual' : off > 0 ? 'strong' : 'weak'
}
export const averageOf = (rows: SpellRow[]): number => rows.reduce((sum, r) => sum + r.wins, 0) / Math.max(1, rows.reduce((sum, r) => sum + r.duels, 0))

/** The battle that the most players have reached but not won, and the one that takes the most tries. */
export function troubles(rows: BattleRow[]): { stop: BattleRow | null; hard: BattleRow | null } {
  const most = (list: BattleRow[], of: (r: BattleRow) => number) => list.reduce<BattleRow | null>((best, r) => (of(r) > (best ? of(best) : 0) ? r : best), null)
  return {
    stop: most(rows.filter((r) => r.reached >= ENOUGH), (r) => r.reached - r.won),
    hard: most(rows.filter((r) => r.tries >= ENOUGH && r.wins), (r) => r.tries / r.wins),
  }
}
