// The real-time duel. Pure, whole numbers only, no randomness: the same inputs always give the same fight, on every
// computer. Online play depends on that: both sides run this file and exchange nothing but inputs.
import { POWER_PERCENT, type Tier } from './rune.ts'
import { RATE, spellOf, type Spell } from './spells.ts'

export type Side = 0 | 1
export const other = (side: Side): Side => (side === 0 ? 1 : 0)

/** What one player does in one tick. Never trust it: it may come from another computer. */
export type Input = {
  guard: boolean
  /** Shown to the rival as magic gathering, without saying which spell. */
  drawing: boolean
  cast: { page: number; tier: Tier } | null
}
export const IDLE: Input = { guard: false, drawing: false, cast: null }

export type Casting = { spell: string; tier: Tier; surged: boolean; from: number; until: number; left: number }
/** What levels and upgrades add. Nothing at all is a mage of level 1. */
export type Power = {
  /** Points spent, 0 to 10 each. */
  health: number
  mana: number
  guard: number
  /** Spell id to its level, 2 to 5. A spell that is missing is at level 1. */
  spells: Record<string, number>
}
export const NO_POWER: Power = { health: 0, mana: 0, guard: 0, spells: {} }
export const MAX_POINTS = 10
export const MAX_SPELL_LEVEL = 5

/** The one rule a special duel changes, for both mages. */
export type Twist = 'thin' | 'storm' | 'crumbling' | 'glass' | 'veiled' | 'gauntlet'
/** What a duel starts from, besides the books. start: the health that side 0 brings from the duel before. */
export type Terms = { powers?: readonly [Power, Power]; twist?: Twist | null; start?: number }

export type Fighter = {
  health: number
  /** The most health this mage can have, and the most guard, in sixtieths. Mana and focus always end at FULL. */
  fullHealth: number
  fullGuard: number
  /** Mana gained per tick, and in how many of every ten ticks one more: one for each point spent. */
  manaRate: number
  manaExtra: number
  /** Spell levels, by page. */
  levels: number[]
  /** In sixtieths of a point, so that a rate per second is a whole number per tick. guard and focus too. */
  mana: number
  guard: number
  focus: number
  /** Spell ids, by page. */
  book: string[]
  /** The tick from which each page can be cast again. */
  ready: number[]
  drawing: boolean
  casting: Casting | null
  /** A rune finished during another spell's windup: cast next. */
  queued: { page: number; tier: Tier } | null
  /** The tick the guard went up, or null. */
  raised: number | null
  /** This raise has already thrown something back. */
  parried: boolean
  guardReady: number
  staggered: number
  ward: { spell: string; tier: Tier; left: number; until: number } | null
  burn: { left: number; next: number }
  jinxed: number
}
/** side is who sent it. It covers the distance between the ticks from and lands. */
export type Shot = { id: number; side: Side; spell: string; tier: Tier; power: number; from: number; lands: number; rally: number }
export type Outcome = Side | 'draw' | null
export type Fight = {
  tick: number; fighters: [Fighter, Fighter]; shots: Shot[]; nextId: number; outcome: Outcome
  /** The tick from which the ruin crumbles. */
  crumble: number
}

/** side is always the mage it happens to, except for windup, launch and ward, where it is the caster. */
export type FightEvent =
  | { type: 'windup'; side: Side; spell: Spell; tier: Tier; surged: boolean; ticks: number }
  | { type: 'refused'; side: Side; reason: 'mana' | 'rest' | 'staggered'; page: number }
  | { type: 'drop'; side: Side; reason: 'guard' | 'hit' }
  | { type: 'launch'; side: Side; shot: Shot; last: boolean }
  | { type: 'ward'; side: Side; spell: Spell; tier: Tier }
  | { type: 'wardEnd'; side: Side; broken: boolean }
  | { type: 'guard'; side: Side; up: boolean }
  /** Two strikes met in the air. winner flies on, weakened. */
  | { type: 'clash'; shots: [number, number]; winner: number | null }
  /** Blocked at the last moment. back: the strike now flies at its sender. */
  | { type: 'parry'; side: Side; shot: Shot; back: boolean }
  | { type: 'guarded'; side: Side; shot: Shot; broken: boolean }
  | { type: 'absorb'; side: Side; shot: Shot; back: boolean }
  | { type: 'hit'; side: Side; shot: Shot }
  | { type: 'damage'; side: Side; amount: number; source: 'spell' | 'chip' | 'burn' | 'crumble'; health: number }
  | { type: 'heal'; side: Side; amount: number; health: number }
  | { type: 'status'; side: Side; status: 'burn' | 'jinx' }
  | { type: 'drain'; side: Side; amount: number }
  | { type: 'focus'; side: Side }
  | { type: 'outcome'; outcome: Side | 'draw' }

/** At level 1. Use fullHealth for the mage at hand. */
export const MAX_HEALTH = 100
export const PAGES = 6
/** Full mana, guard and focus, in sixtieths. */
export const FULL = 100 * RATE
/** Ticks after raising the guard in which it throws strikes back, without points. See parryTicks. */
export const PARRY = 13
/** Sixtieths of a point per tick. */
export const MANA_RATE = 11
const THIN_MANA = 7
const STORM_MANA = 18
const HEALTH_POINT = 1
/** Percent less rest for every page. Mana alone is worth little to a mage who has no time to spend it. */
export const MANA_POINT = 2
/** Percent more of everything a guard does: what it holds, how long it throws strikes back, and how hard. */
const GUARD_POINT = 3
/** Percent more power at each spell level. More than this, and ten levels decide too much: see tests/growth.test.ts. */
const LEVEL_POWER = [0, 2, 5, 8, 11]
/** Percent less rest for each spell level above the first. */
const LEVEL_REST = 2
const HEAL = 8
const GUARD_COST = 14
const GUARD_RATE = 22
const GUARD_GAP = 18
const STAGGER = 66
const JINX = 5 * RATE
const BURNS = 5
const BURN_GAP = 45
const VOLLEY_GAP = 15
/** From here the ruin crumbles, so every duel ends. */
export const CRUMBLE = 100 * RATE
const EARLY_CRUMBLE = 25 * RATE

const SIDES = [0, 1] as const
const percent = (n: number, by: number) => Math.floor((n * by) / 100)
/** In percent of a guard without points. Always a whole number. */
const strength = (f: Fighter) => (f.fullGuard * 100) / FULL
/** Ticks after raising the guard in which this mage throws back a strike that has been returned this often. */
export const parryTicks = (f: Fighter, rally: number) => Math.max(6, percent(PARRY, strength(f)) - rally * 2)

export function newFight(books: [string[], string[]], { powers = [NO_POWER, NO_POWER], twist = null, start }: Terms = {}): Fight {
  const fighter = (book: string[], power: Power): Fighter => {
    if (book.length === 0 || book.length > PAGES || new Set(book).size !== book.length) throw new Error('A grimoire holds one to six different spells')
    book.forEach(spellOf)
    const fullHealth = percent(MAX_HEALTH + HEALTH_POINT * power.health, twist === 'glass' ? 50 : 100)
    const fullGuard = percent(FULL, 100 + GUARD_POINT * power.guard)
    return {
      health: fullHealth, fullHealth, fullGuard, manaRate: twist === 'thin' ? THIN_MANA : twist === 'storm' ? STORM_MANA : MANA_RATE, manaExtra: power.mana,
      levels: book.map((id) => power.spells[id] ?? 1),
      mana: FULL / 2, guard: fullGuard, focus: 0, book: [...book], ready: book.map(() => 0), drawing: false, casting: null, queued: null,
      raised: null, parried: false, guardReady: 0, staggered: 0, ward: null, burn: { left: 0, next: 0 }, jinxed: 0,
    }
  }
  const fighters: [Fighter, Fighter] = [fighter(books[0], powers[0]), fighter(books[1], powers[1])]
  if (start !== undefined) fighters[0].health = Math.min(fighters[0].fullHealth, Math.max(1, start))
  return { tick: 0, fighters, shots: [], nextId: 1, outcome: null, crumble: twist === 'crumbling' ? EARLY_CRUMBLE : CRUMBLE }
}

/** Puts a fallen mage back on their feet with half their health, and clears the air. */
export function revive(fight: Fight, side: Side): void {
  const f = fight.fighters[side]
  Object.assign(f, { health: Math.ceil(f.fullHealth / 2), guard: f.fullGuard, staggered: 0, jinxed: 0, burn: { left: 0, next: 0 } })
  fight.shots = []
  for (const each of fight.fighters) each.casting = each.queued = null
  fight.crumble = Math.max(fight.crumble, fight.tick + EARLY_CRUMBLE)
  fight.outcome = null
}

/** Advances the fight by one tick, in place, and reports what happened. */
export function step(fight: Fight, inputs: readonly [Input, Input]): FightEvent[] {
  const events: FightEvent[] = []
  if (fight.outcome !== null) return events
  const now = ++fight.tick
  for (const side of SIDES) act(fight, side, inputs[side], events)
  for (const side of SIDES) release(fight, side, events)
  if (fight.shots.length) {
    collide(fight, events)
    // Everything due this tick lands together, whoever is listed first.
    const due = fight.shots.filter((s) => s.lands <= now)
    if (due.length) fight.shots = fight.shots.filter((s) => s.lands > now)
    for (const shot of due) land(fight, shot, events)
  }
  for (const side of SIDES) endure(fight, side, events)

  const a = fight.fighters[0].health === 0, b = fight.fighters[1].health === 0
  if (a || b) {
    fight.outcome = a && b ? 'draw' : a ? 1 : 0
    events.push({ type: 'outcome', outcome: fight.outcome })
  }
  return events
}

function act(fight: Fight, side: Side, input: Input, events: FightEvent[]): void {
  const f = fight.fighters[side], now = fight.tick
  const steady = now >= f.staggered
  if (input.guard && steady && f.raised === null && now >= f.guardReady && f.guard > 0) {
    f.raised = now
    f.parried = false
    f.queued = null
    events.push({ type: 'guard', side, up: true })
    if (f.casting) {
      f.mana = Math.min(FULL, f.mana + (spellOf(f.casting.spell).mana * RATE) / 2) // a feint costs half
      drop(f, side, 'guard', events)
    }
  } else if (!input.guard && f.raised !== null) lower(f, side, now + (f.parried ? 1 : GUARD_GAP), events)
  f.drawing = input.drawing === true && steady && f.raised === null

  const cast = input.cast
  if (!cast || f.raised !== null || !Object.hasOwn(POWER_PERCENT, cast.tier) || !Object.hasOwn(f.ready, cast.page) || typeof cast.page !== 'number') return
  if (f.casting) f.queued = { page: cast.page, tier: cast.tier }
  else begin(fight, side, cast.page, cast.tier, events)
}

function begin(fight: Fight, side: Side, page: number, tier: Tier, events: FightEvent[]): void {
  const f = fight.fighters[side], now = fight.tick, spell = spellOf(f.book[page])
  const reason = now < f.staggered ? 'staggered' : now < f.ready[page] ? 'rest' : f.mana < spell.mana * RATE ? 'mana' : null
  if (reason) return void events.push({ type: 'refused', side, reason, page })
  const surged = f.focus >= FULL && spell.weight !== 'quick'
  if (surged) f.focus = 0
  const ticks = surged ? Math.floor(spell.windup / 2) : spell.windup
  f.mana -= spell.mana * RATE
  f.ready[page] = now + ticks + percent(spell.rest, 100 - LEVEL_REST * (f.levels[page] - 1) - MANA_POINT * f.manaExtra)
  f.casting = { spell: spell.id, tier, surged, from: now, until: now + ticks, left: spell.count }
  if (tier === 'perfect') inspire(f, side, 14, events)
  events.push({ type: 'windup', side, spell, tier, surged, ticks })
}

function release(fight: Fight, side: Side, events: FightEvent[]): void {
  const f = fight.fighters[side], now = fight.tick, casting = f.casting
  if (!casting || now < casting.until) return
  const spell = spellOf(casting.spell)
  const level = f.levels[f.book.indexOf(spell.id)]
  let power = percent(spell.power, POWER_PERCENT[casting.tier])
  power += Math.round((power * LEVEL_POWER[level - 1]) / 100)
  if (casting.surged) power = percent(power, 150)
  if (now < f.jinxed) power = percent(power, 75)
  power = Math.max(1, power)

  if (spell.type === 'ward') {
    if (f.ward) events.push({ type: 'wardEnd', side, broken: false })
    f.ward = { spell: spell.id, tier: casting.tier, left: power, until: now + spell.flight }
    events.push({ type: 'ward', side, spell, tier: casting.tier })
    if (spell.extra === 'heal') heal(f, side, percent(HEAL, POWER_PERCENT[casting.tier]), events)
    casting.left = 0
  } else {
    casting.left--
    const shot: Shot = { id: fight.nextId++, side, spell: spell.id, tier: casting.tier, power, from: now, lands: now + spell.flight, rally: 0 }
    fight.shots.push(shot)
    events.push({ type: 'launch', side, shot, last: casting.left === 0 })
  }
  if (casting.left > 0) casting.until = now + VOLLEY_GAP
  else {
    f.casting = null
    const next = f.queued
    f.queued = null
    if (next) begin(fight, side, next.page, next.tier, events)
  }
}

/** Strikes flying at each other meet when their distances add up to the whole way. */
function collide(fight: Fight, events: FightEvent[]): void {
  const now = fight.tick
  if (!fight.shots.some((s) => s.side === 0) || !fight.shots.some((s) => s.side === 1)) return
  const flying = (side: Side) => fight.shots.filter((s) => s.side === side && spellOf(s.spell).lane === 'air')
  for (const a of flying(0)) {
    for (const b of flying(1)) {
      if (a.power === 0 || b.power === 0) continue
      const wayA = a.lands - a.from, wayB = b.lands - b.from
      if ((now - a.from) * wayB + (now - b.from) * wayA < wayA * wayB) continue
      const [strong, weak] = a.power >= b.power ? [a, b] : [b, a]
      const tie = a.power === b.power
      strong.power = tie ? 0 : Math.max(1, strong.power - Math.floor(weak.power / 2))
      weak.power = 0
      events.push({ type: 'clash', shots: [a.id, b.id], winner: tie ? null : strong.id })
    }
  }
  fight.shots = fight.shots.filter((s) => s.power > 0)
}

function land(fight: Fight, shot: Shot, events: FightEvent[]): void {
  const side = other(shot.side), f = fight.fighters[side], foe = fight.fighters[shot.side], now = fight.tick
  const spell = spellOf(shot.spell)
  const turnBack = () => {
    const way = Math.max(20, percent(shot.lands - shot.from, 80))
    fight.shots.push({ ...shot, side, from: now, lands: now + way, rally: shot.rally + 1 })
  }

  if (spell.type === 'strike' && f.raised !== null && now - f.raised <= parryTicks(f, shot.rally)) {
    const back = spell.lane === 'air'
    events.push({ type: 'parry', side, shot, back })
    inspire(f, side, back ? 20 : 45, events)
    f.parried = true // which leaves the guard free to rise again at once
    if (back) {
      shot.power = percent(shot.power, 115) + percent(spell.power, strength(f) - 100)
      turnBack()
    }
    return
  }

  if (f.ward && (spell.type === 'strike' || spellOf(f.ward.spell).extra === 'seal')) {
    const { extra } = spellOf(f.ward.spell)
    const stopped = Math.min(f.ward.left, shot.power)
    f.ward.left -= stopped
    const back = extra === 'reflect' && spell.lane === 'air'
    events.push({ type: 'absorb', side, shot, back })
    shot.power -= stopped
    if (extra === 'burn') ignite(foe, shot.side, now, events)
    if (back) {
      const rest = shot.power
      shot.power = stopped
      turnBack()
      shot.power = rest
    }
    if (f.ward.left === 0 || back) {
      events.push({ type: 'wardEnd', side, broken: true })
      f.ward = null
    }
    if (shot.power === 0) return
  }

  if (spell.type === 'strike' && f.raised !== null) {
    f.guard = Math.max(0, f.guard - shot.power * 3 * RATE)
    const broken = spell.weight === 'grand' || f.guard === 0
    events.push({ type: 'guarded', side, shot, broken })
    if (broken) {
      f.guard = 0
      f.staggered = now + STAGGER
      lower(f, side, now + STAGGER, events)
    }
    hurt(f, side, Math.max(1, percent(shot.power, broken ? 60 : 20)), 'chip', events)
    return
  }

  events.push({ type: 'hit', side, shot })
  hurt(f, side, shot.power, 'spell', events)
  inspire(foe, shot.side, 9, events)
  if (f.health === 0) return
  if (spell.extra === 'burn') ignite(f, side, now, events)
  else if (spell.extra === 'jinx') {
    f.jinxed = now + JINX
    events.push({ type: 'status', side, status: 'jinx' })
  } else if (spell.extra === 'drain') {
    const taken = Math.min(f.mana, (spell.weight === 'quick' ? 7 : spell.weight === 'grand' ? 30 : 16) * RATE)
    f.mana -= taken
    events.push({ type: 'drain', side, amount: Math.round(taken / RATE) })
  }
  // Only spells that take their time can be knocked out of the hand.
  if (spell.type === 'strike' && f.casting && !f.casting.surged) {
    const caught = spellOf(f.casting.spell)
    if (caught.type === 'hex' || caught.weight === 'grand') {
      f.queued = null
      drop(f, side, 'hit', events)
    }
  }
}

/** What passes by itself: burning, mana, guard, the ward running out, and the crumbling ruin. */
function endure(fight: Fight, side: Side, events: FightEvent[]): void {
  const f = fight.fighters[side], now = fight.tick
  if (f.burn.left > 0 && now >= f.burn.next) {
    f.burn.left--
    f.burn.next = now + BURN_GAP
    hurt(f, side, 1, 'burn', events)
  }
  const late = now - fight.crumble
  if (late > 0 && late % Math.max(12, RATE - 6 * Math.floor(late / (5 * RATE))) === 0) hurt(f, side, 1, 'crumble', events)
  f.mana = Math.min(FULL, f.mana + f.manaRate + (now % 10 < f.manaExtra ? 1 : 0))
  if (f.raised === null) f.guard = Math.min(f.fullGuard, f.guard + (now < f.staggered ? 0 : GUARD_RATE))
  else if ((f.guard = Math.max(0, f.guard - GUARD_COST)) === 0) lower(f, side, now + GUARD_GAP * 2, events)
  if (f.ward && now >= f.ward.until) {
    f.ward = null
    events.push({ type: 'wardEnd', side, broken: false })
  }
}

function lower(f: Fighter, side: Side, again: number, events: FightEvent[]): void {
  f.raised = null
  f.guardReady = Math.max(f.guardReady, again)
  events.push({ type: 'guard', side, up: false })
}

function drop(f: Fighter, side: Side, reason: 'guard' | 'hit', events: FightEvent[]): void {
  f.casting = null
  events.push({ type: 'drop', side, reason })
}

function hurt(f: Fighter, side: Side, amount: number, source: 'spell' | 'chip' | 'burn' | 'crumble', events: FightEvent[]): void {
  if (f.health === 0) return
  f.health = Math.max(0, f.health - amount)
  events.push({ type: 'damage', side, amount, source, health: f.health })
}

function heal(f: Fighter, side: Side, most: number, events: FightEvent[]): void {
  const amount = Math.min(most, f.fullHealth - f.health)
  if (amount <= 0) return
  f.health += amount
  events.push({ type: 'heal', side, amount, health: f.health })
}

function ignite(f: Fighter, side: Side, now: number, events: FightEvent[]): void {
  // A new flame adds fuel but never delays the next burn.
  f.burn = { left: BURNS, next: f.burn.left > 0 ? f.burn.next : now + BURN_GAP }
  events.push({ type: 'status', side, status: 'burn' })
}

/** Focus comes from skill: perfect runes, parries and clean hits. Full focus surges the next spell that isn't quick. */
function inspire(f: Fighter, side: Side, points: number, events: FightEvent[]): void {
  const before = f.focus
  f.focus = Math.min(FULL, f.focus + points * RATE)
  if (before < FULL && f.focus === FULL) events.push({ type: 'focus', side })
}
