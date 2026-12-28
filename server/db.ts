// The database: Postgres at DATABASE_URL, or a small one inside this process for tests and `npm run dev`.
import pg from 'pg'

/** Runs SQL with $1, $2 for values. Numbers come back as numbers, timestamps as Date, dates as 2026-12-31. Pass JSON as JSON.stringify(x) with $1::jsonb. */
export type Query = <T = any>(sql: string, values?: unknown[]) => Promise<T[]>
export interface Db {
  query: Query
  /** All of it happens, or nothing. */
  together<T>(work: (query: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** Every statement can run again on a database that has it already. Add to the end; never change what is live. */
const SCHEMA = `
create table if not exists players (
  id bigint generated always as identity primary key,
  name text not null,                       -- what others see
  login text,                               -- the name they sign in with, which a renamed player keeps. null: a guest, or from a portal
  password text,                            -- scrypt, with its salt
  recovery text,                            -- sha256 of the code
  portal_id text unique,                    -- crazygames:<their id>
  portal_name text,                         -- their name there when they last came. Only a new one replaces name, or an admin's change would not last
  site text not null default 'site',
  progress jsonb not null,                  -- the save. Its name and rating are only copies: the columns count
  rev integer not null default 1,
  rating integer not null default 1000,
  imported integer,                         -- the rating an old save brought along
  duels integer not null default 0,         -- ranked duels that counted
  wins integer not null default 0,
  banned_until timestamptz,                 -- the year 9999: for good
  ban_reason text not null default '',
  notice text,
  joined timestamptz not null default now(),
  seen timestamptz not null default now()
);
create unique index if not exists players_login on players (lower(login));
create unique index if not exists players_name on players (lower(name)) where login is not null or portal_id is not null; -- guests' made-up names can meet
create index if not exists players_rating on players (rating desc, id) where duels > 0;
create index if not exists players_seen on players (seen desc);

create table if not exists sessions (
  hash text primary key,                    -- sha256 of the token: a stolen database opens no account
  player bigint not null references players on delete cascade,
  used timestamptz not null default now()
);
create index if not exists sessions_player on sessions (player);

create table if not exists duels (
  id bigint generated always as identity primary key,
  key text unique,                          -- from the game, so that a report counts once
  mode text not null,                       -- story, ranked, friend
  battle text,
  hard boolean not null default false,
  site text not null default 'site',
  at timestamptz not null default now(),    -- when it began
  ended text not null default 'open',       -- open, done, left, broken
  seconds integer not null default 0,
  outcome text,                             -- win, lose, draw: for player
  player bigint references players on delete set null,
  foe bigint references players on delete set null,
  foe_name text not null default '',
  bot boolean not null default false,
  terms jsonb,                              -- of an open duel with a bot: a BotDuel
  before integer, after integer, foe_before integer, foe_after integer, -- ratings
  level integer not null default 1, foe_level integer not null default 1,
  book text[] not null default '{}', foe_book text[] not null default '{}',
  casts jsonb not null default '{}', foe_casts jsonb not null default '{}', -- spell id to how often
  parries integer not null default 0, foe_parries integer not null default 0,
  perfects integer not null default 0, foe_perfects integer not null default 0,
  runes integer not null default 0, foe_runes integer not null default 0, -- all runes cast, to compare perfects with
  health integer not null default 0         -- left, in percent
);
create index if not exists duels_player on duels (player, at desc);
create index if not exists duels_foe on duels (foe, at desc) where foe is not null;
create index if not exists duels_at on duels (at desc);

create table if not exists active (         -- who played on which day, in UTC
  day date not null,
  player bigint not null references players on delete cascade,
  primary key (day, player)
);
create index if not exists active_player on active (player);

create table if not exists admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  action text not null,
  player bigint,                            -- no reference: the log outlives them
  player_name text not null default '',
  detail text not null default ''
);
create index if not exists admin_log_player on admin_log (player);
`

const INT8 = 20, DATE = 1082, NUMERIC = 1700

/** Never fails and never waits: the first query connects, and creates the tables. If that fails, the next one tries again. */
export function open(url: string): Db {
  pg.types.setTypeParser(INT8, Number)
  pg.types.setTypeParser(NUMERIC, Number)
  pg.types.setTypeParser(DATE, String)
  // Idle lines are dropped soon, so that a database that sleeps when nobody asks can sleep.
  // The time limit is kept here and not by the server: a pooler like Neon's refuses to pass that setting on.
  const pool = new pg.Pool({ connectionString: url.replace('sslmode=require', 'sslmode=verify-full'), max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000, query_timeout: 15_000 })
  pool.on('error', (error) => console.error('database:', error.message)) // an idle line broke: the pool opens another
  const ready = once(() => pool.query(SCHEMA))
  return {
    async query(sql, values) {
      await ready()
      return (await pool.query(sql, values)).rows
    },
    async together(work) {
      await ready()
      const line = await pool.connect()
      let broken: Error | undefined
      try {
        await line.query('begin')
        const result = await work(async (sql, values) => (await line.query(sql, values)).rows)
        await line.query('commit')
        return result
      } catch (error) {
        await line.query('rollback').catch((e: Error) => { broken = e })
        throw error
      } finally {
        line.release(broken)
      }
    },
    close: () => pool.end(),
  }
}

/** Postgres inside this process. folder: where it is kept. Without one it is gone afterwards. */
export function openLocal(folder?: string): Db {
  const start = once(async () => {
    const { PGlite } = await import('@electric-sql/pglite') // only installed for development
    const db = new PGlite({ dataDir: folder, parsers: { [INT8]: Number, [NUMERIC]: Number, [DATE]: String } })
    await db.exec(SCHEMA)
    return db
  })
  return {
    query: async (sql, values) => (await (await start()).query<any>(sql, values)).rows,
    together: async (work) => (await start()).transaction((line) => work(async (sql, values) => (await line.query<any>(sql, values)).rows)),
    close: async () => (await start()).close(),
  }
}

/** Runs once, however many wait for it, and again only if it failed. */
function once<T>(work: () => Promise<T>): () => Promise<T> {
  let done: Promise<T> | null = null
  return () => done ??= work().catch((error) => { done = null; throw error })
}
