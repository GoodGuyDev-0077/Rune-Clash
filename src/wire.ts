// What the game, the admin page and the server say to each other over HTTP. JSON both ways, and only types in here.
// Whoever is signed in sends "Authorization: Bearer <token>". Anything that fails answers with a Refused and a status of 400 or more.
import type { Power } from './rules/fight.ts'
import type { Mode, Progress } from './types.ts'

export type Outcome = 'win' | 'lose' | 'draw'
export type Site = 'site' | 'crazygames'

/** error: a short code, for programs. message: a sentence for the player. */
export type Refused = { error: RefusedCode; message: string; ban?: Ban; me?: Me }
export type RefusedCode =
  | 'invalid' // something in the request can't be: message says what
  | 'taken' // the name belongs to somebody else
  | 'wrong' // name, password or recovery code don't fit
  | 'signedOut' // no token, or one that is no longer good
  | 'banned' // ban says until when and why
  | 'behind' // the save on the server is newer: me holds it
  | 'often' // too many tries
  | 'missing' // there is no such thing
  | 'off' // the server has no database, or can't reach it

/** until: an ISO time. null: for good. */
export type Ban = { until: string | null; reason: string }

/** The player's own account, as only they see it. */
export type Me = {
  id: number
  /** What others see. progress.name is the same. */
  name: string
  /** No name and password yet: the account is lost with this browser. */
  guest: boolean
  /** Signed in through CrazyGames, so there is no password. */
  portal: boolean
  /** progress.rating is the same. Only the server changes it. */
  rating: number
  /** Place on the leaderboard, from 1. null: not on it. */
  place: number | null
  /** Goes up with every change of the save. */
  rev: number
  progress: Progress
  ban: Ban | null
  /** Something an admin did that the player should hear about, once. */
  notice: string | null
}
export type Session = { token: string; me: Me }

/*
  Accounts: server/accounts.ts
  POST   /api/guest        GuestAsk            → Session   the first thing worth keeping has happened
  POST   /api/signup       SignUpAsk           → { me: Me; recovery: string }   the guest gets a name and a password
  POST   /api/login        LogInAsk            → Session
  POST   /api/recover      RecoverAsk          → Session & { recovery: string }   a new password, and a new code
  POST   /api/portal       PortalAsk           → Session   CrazyGames vouches for them. A guest's token may come along: a new account is then made of that guest
  POST   /api/logout                           → {}
  GET    /api/me                               → Me        clears notice
  PUT    /api/me/progress  SaveAsk             → { rev: number }, or 'behind'
  DELETE /api/me           { password?: string } → {}      everything about them is gone
  POST   /api/duels        { duels: DuelReport[] } → {}     story and friends' duels, for the statistics only. At most 50
*/
export type GuestAsk = { progress: Progress; site: Site }
export type SignUpAsk = { name: string; password: string }
export type LogInAsk = { name: string; password: string }
export type RecoverAsk = { name: string; recovery: string; password: string }
/** token: from CrazyGames' SDK. progress: for a new account. */
export type PortalAsk = { token: string; progress: Progress }
/** rev: the one this save is based on. */
export type SaveAsk = { rev: number; progress: Progress }
/** key: made up by the game, so that a report sent twice counts once. */
export type DuelReport = {
  key: string
  mode: Exclude<Mode, 'ranked'>
  /** Id of a story battle. */
  battle: string | null
  hard: boolean
  /** null: they left in the middle. */
  outcome: Outcome | null
  seconds: number
  parries: number
  perfects: number
  level: number
  book: string[]
  /** Health left, in percent. */
  health: number
  /** ISO time of its end. */
  at: string
}

/*
  Ranked: server/ranked.ts
  GET    /api/leaderboard                      → Board     me is null without a token
  POST   /api/ranked/ticket { build: string }  → Ticket    to stand in line: /match/<ticket> on the WebSocket
  POST   /api/ranked/bot    { build: string }  → BotDuel   nobody came. From now on it is a loss, until its moves arrive
  POST   /api/ranked/bot/:id { moves: number[] } → Rated    [input, times, input, times, ...], or [] to give up
*/
export type BoardRow = { place: number; name: string; rating: number; level: number; wins: number; duels: number; you: boolean }
/** top: the best hundred. me: the player's own row, also when it is among them. */
export type Board = { top: BoardRow[]; me: BoardRow | null; players: number }
/** Good for one place in the line, for a minute. What the server knows of the player is what counts in the duel. */
export type Ticket = { ticket: string }
export type Side = { name: string; level: number; rating: number; book: string[]; power: Power }
/** Everything both sides need to run the same fight. The player is side 0. rating: also decides how well the bot plays. */
export type BotDuel = { id: number; seed: number; me: Side; bot: Side & { mage: string } }
export type Rated = { outcome: Outcome; before: number; after: number }
/*
  On the WebSocket the server's own notices start with "!":
  /match/<ticket>          "!match <code> <key>" the room to meet in, and the key to one of its two seats. "!full" or "!no" (a bad ticket)
  /duel/<code>/<key>       a ranked room. When the duel is over: "!rated <Rated as JSON>", or "!unrated" when it doesn't count
  /duel/<code>             a friend's room, as ever
*/

/*
  Admin: server/admin.ts. The token is an admin's own.
  POST   /api/admin/login { key: string }      → { token: string }
  GET    /api/admin/overview?days=30           → Overview
  GET    /api/admin/players?q=&show=&sort=&page= → { total: number; rows: PlayerRow[] }     50 a page, from 0
  GET    /api/admin/players/:id                → PlayerDetail
  POST   /api/admin/players/:id/ban { days: number | null; reason: string } → PlayerDetail    null: for good
  POST   /api/admin/players/:id/unban          → PlayerDetail
  POST   /api/admin/players/:id/name { name: string }     → PlayerDetail
  POST   /api/admin/players/:id/rating { rating: number } → PlayerDetail
  POST   /api/admin/players/:id/ink { ink: number }       → PlayerDetail
  POST   /api/admin/players/:id/recovery       → { recovery: string }     for a player who has lost theirs
  DELETE /api/admin/players/:id                → {}
  GET    /api/admin/duels?mode=&outcome=&player=&page= → { total: number; rows: DuelRow[] }  50 a page, from 0
  GET    /api/admin/battles                    → BattleRow[]    in the order of the story
  GET    /api/admin/spells?days=30             → SpellRow[]
  GET    /api/admin/log?page=                  → { total: number; rows: LogRow[] }           50 a page, from 0
*/
export type Show = 'all' | 'named' | 'guests' | 'banned' | 'imported'
export type Sort = 'seen' | 'new' | 'rating' | 'level' | 'duels' | 'name'
export type Overview = {
  now: { rooms: number; waiting: number }
  players: { total: number; named: number; banned: number }
  /** One for each of the last days, the oldest first, days without anything included. day: 2026-12-31, in UTC. active: played at least one duel or changed their save. */
  days: { day: string; joined: number; active: number; story: number; ranked: number; friend: number; minutes: number }[]
  /** Of the players who joined long enough ago, the share that was back 1, 7 and 30 days later, 0-1. null: nobody yet. */
  back: { day1: number | null; day7: number | null; day30: number | null }
  ranked: { bots: number; people: number; broken: number }
}
export type PlayerRow = {
  id: number; name: string; guest: boolean; site: Site; level: number; rating: number
  /** The rating their old save claimed when it came over. null: it was the lowest, or they are new. */
  imported: number | null
  duels: number; wins: number; won: number; joined: string; seen: string; ban: Ban | null
}
export type PlayerDetail = PlayerRow & {
  progress: Progress
  /** Oldest first, at most 200. */
  ratings: { at: string; rating: number }[]
  /** Share of duels won, of runes drawn perfectly and strikes thrown back per duel, in ranked duels. A cheater stands out here. */
  ranked: { duels: number; wins: number; perfects: number; parries: number; left: number }
  /** The latest 20. */
  duels20: DuelRow[]
  log: LogRow[]
}
export type DuelRow = {
  id: number; mode: Mode; at: string; seconds: number
  /** open: still going on. left: somebody gave up. broken: a line broke, so it doesn't count. */
  ended: 'open' | 'done' | 'left' | 'broken'
  player: { id: number | null; name: string }
  /** id null: a bot, a rival, or a deleted player. */
  foe: { id: number | null; name: string }
  bot: boolean; battle: string | null; hard: boolean
  outcome: Outcome | null
  rating: { before: number; after: number } | null
}
/** reached: players who have it as their next battle or behind them. won: players behind it. tries, wins, left: duels. */
export type BattleRow = { battle: string; name: string; chapter: number; reached: number; won: number; tries: number; wins: number; left: number; seconds: number }
/** Ranked duels only. duels: how many books it was in. wins: how many of those won. casts: how often it was cast. */
export type SpellRow = { spell: string; name: string; duels: number; wins: number; casts: number }
export type LogRow = { id: number; at: string; action: string; player: { id: number | null; name: string } | null; detail: string }
