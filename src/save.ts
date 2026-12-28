// What the player has achieved, kept between visits. Nothing read back is trusted.
import { portal } from './portal.ts'
import { MAX_POINTS, MAX_SPELL_LEVEL, PAGES } from './rules/fight.ts'
import { earn, pointsLeft } from './rules/growth.ts'
import { BATTLES, STARTERS } from './rules/ladder.ts'
import { MAX_RATING, START_RATING } from './rules/rank.ts'
import { SPELLS } from './rules/spells.ts'
import type { Progress } from './types.ts'

const KEY = 'runeclash.save'
/** Where games before the story kept theirs, which don't know version 2 and would write over it. */
const OLD_KEY = 'runeclash.progress'
const VERSION = 2

const FIRST = ['Alder', 'Ansel', 'Briar', 'Cedric', 'Clover', 'Corin', 'Dahlia', 'Edda', 'Elowen', 'Fennel', 'Finch', 'Flora', 'Garnet', 'Gideon', 'Hazel', 'Hester',
  'Hollis', 'Imogen', 'Iris', 'Jasper', 'Juniper', 'Kestrel', 'Laurel', 'Linnet', 'Lorcan', 'Mabel', 'Maren', 'Nerys', 'Oriel', 'Osric', 'Otis', 'Perrin', 'Petra',
  'Rowan', 'Rufus', 'Saffron', 'Silas', 'Sorrel', 'Tansy', 'Thea', 'Tobias', 'Wilmot', 'Wren', 'Yarrow']
const LAST = ['Ashdown', 'Barley', 'Birdsong', 'Bramble', 'Candle', 'Cobble', 'Fairwind', 'Farrow', 'Fernsby', 'Frostwick', 'Glimmer', 'Greycloak', 'Harrow', 'Hearth',
  'Inkwell', 'Ironleaf', 'Kettle', 'Lantern', 'Larkspur', 'Meadow', 'Merrow', 'Milestone', 'Moonfall', 'Mossbank', 'Nightjar', 'Oakley', 'Parchment', 'Pebble',
  'Primrose', 'Quince', 'Ravenby', 'Rushlight', 'Sparrow', 'Starling', 'Stormcrow', 'Sundial', 'Thimble', 'Thistle', 'Umber', 'Wayfarer', 'Whisper', 'Wickham',
  'Windmere', 'Winter']
const any = (list: string[]) => list[Math.floor(Math.random() * list.length)]

/** A name for a mage, for the player or for a computer that stands in for one. */
export const newName = (): string => `${any(FIRST)} ${any(LAST)}`

/** A name as others may see it: nothing in it means anything in HTML. null: not a name. */
export const validName = (x: unknown): string | null => (typeof x === 'string' && /^[\w. ]{1,20}$/.test(x) && /[a-z\d]/i.test(x) ? x : null)

/** The spell ids in a saved list, each once. Anything else in there is dropped. */
export const spellIds = (list: unknown) => [...new Set(Array.isArray(list) ? list : [])].filter((id): id is string => SPELLS.some((s) => s.id === id))

const count = (n: unknown) => (Number.isSafeInteger(n) ? Math.max(0, n as number) : 0)
const day = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) ? x : '')

/** Version 1 counted beaten rivals. The battles up to the last of them are won, and have brought what they bring today. */
function converted(beaten: unknown) {
  const rivals = BATTLES.filter((b) => b.kind === 'rival')
  const last = rivals[Math.min(count(beaten), rivals.length) - 1]
  const won = last ? BATTLES.indexOf(last) + 1 : 0
  const earned = BATTLES.slice(0, won).map((b) => earn({ mode: 'story', outcome: 'win', level: Math.max(...b.foes.map((f) => f.level)), hard: false }))
  return { won, xp: earned.reduce((sum, e) => sum + e.xp, 0), ink: earned.reduce((sum, e) => sum + e.ink, 0) }
}

export function loadProgress(): Progress {
  let raw: Record<string, any> | null = null
  try {
    raw = JSON.parse(portal.store.getItem(KEY) ?? portal.store.getItem(OLD_KEY) ?? 'null')
  } catch {} // blocked or broken storage: start fresh
  if (raw?.version === 1) raw = { known: raw.known, equipped: raw.equipped, ...converted(raw.beaten) }
  else if (raw?.version !== VERSION) raw = {}
  const known = spellIds([...STARTERS, ...spellIds(raw.known)])
  const equipped = spellIds(raw.equipped).filter((id) => known.includes(id)).slice(0, PAGES)
  const won = Math.min(BATTLES.length, count(raw.won))
  const progress: Progress = {
    known,
    equipped: equipped.length ? equipped : [...STARTERS],
    won,
    hard: BATTLES.slice(0, won).map((b) => b.id).filter((id) => Array.isArray(raw.hard) && raw.hard.includes(id)),
    xp: count(raw.xp),
    points: { health: count(raw.points?.health), mana: count(raw.points?.mana), guard: count(raw.points?.guard) },
    spells: Object.fromEntries(known.map((id) => [id, Math.min(MAX_SPELL_LEVEL, count(raw.spells?.[id]))] as const).filter(([, level]) => level > 1)),
    ink: count(raw.ink),
    rating: Math.min(MAX_RATING, Math.max(START_RATING, count(raw.rating))),
    winDay: day(raw.winDay),
    giftDay: day(raw.giftDay),
    name: validName(raw.name) ?? newName(),
  }
  // More points than the level gives: all of them can be spent again.
  if (pointsLeft(progress) < 0 || Object.values(progress.points).some((n) => n > MAX_POINTS)) progress.points = { health: 0, mana: 0, guard: 0 }
  return progress
}

export function saveProgress(progress: Progress): void {
  try {
    portal.store.setItem(KEY, JSON.stringify({ version: VERSION, ...progress }))
  } catch {} // blocked or full: progress still holds for this visit
}
