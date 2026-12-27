// Levels and ink: what duels earn, what it costs, and what a mage of a level can bring to a duel.
import type { Mode, Progress } from '../types.ts'
import { MAX_POINTS, MAX_SPELL_LEVEL, type Power } from './fight.ts'
import { SPELLS } from './spells.ts'

export const MAX_LEVEL = 30
/** Ink in the daily gift. */
export const GIFT = 50
/** Ink from one spell level to the next. */
const UPGRADES: Record<number, number> = { 1: 30, 2: 60, 3: 100, 4: 160 }

/** All the experience needed to reach a level. */
export const xpFor = (level: number): number => 5 * (level - 1) * (level + 6)

export function levelOf(xp: number): number {
  let level = 1
  while (level < MAX_LEVEL && xp >= xpFor(level + 1)) level++
  return level
}

export const pointsLeft = ({ xp, points }: Progress): number => levelOf(xp) - 1 - points.health - points.mana - points.guard

/** Ink from this spell level to the next. null: there is no next. */
export const upgradeCost = (level: number): number | null => UPGRADES[level] ?? null

/** What the player brings to a duel. */
export const powerOf = ({ points, spells }: Progress): Power => ({ ...points, spells: { ...spells } })

/** A sensible build for a computer mage: points spread evenly, and one page after the other upgraded, as far as a player of that level can afford. */
export function powerAt(level: number, book: string[]): Power {
  const points = Math.min(level, MAX_LEVEL) - 1
  const upgrades = Math.floor((book.length * (MAX_SPELL_LEVEL - 1) * points) / (MAX_LEVEL - 1))
  const levels = book.map((id, i) => [id, Math.min(MAX_SPELL_LEVEL, 1 + upgrades - (MAX_SPELL_LEVEL - 1) * i)] as const).filter(([, l]) => l > 1)
  return { health: Math.ceil(points / 3), mana: Math.floor((points + 1) / 3), guard: Math.floor(points / 3), spells: Object.fromEntries(levels) }
}

const whole = (n: unknown, least: number, most: number): n is number => Number.isInteger(n) && (n as number) >= least && (n as number) <= most
const plain = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Power from another computer, as a clean copy. null: a mage of this level can't have it. */
export function validPower(x: unknown, level: number): Power | null {
  if (!whole(level, 1, MAX_LEVEL) || !plain(x) || !plain(x.spells)) return null
  const { health, mana, guard } = x
  if (!whole(health, 0, MAX_POINTS) || !whole(mana, 0, MAX_POINTS) || !whole(guard, 0, MAX_POINTS) || health + mana + guard > level - 1) return null
  // Upgrades are paid with ink, and daily gifts bring ink without experience: no level rules out any upgrade.
  const spells = Object.entries(x.spells)
  if (!spells.every(([id, l]) => SPELLS.some((s) => s.id === id) && whole(l, 2, MAX_SPELL_LEVEL))) return null
  return { health, mana, guard, spells: Object.fromEntries(spells) as Record<string, number> }
}

/** What a duel brings. level: of the opponent. */
export function earn({ mode, outcome, level, hard }: { mode: Mode; outcome: 'win' | 'lose' | 'draw'; level: number; hard: boolean }): { xp: number; ink: number } {
  // In percent. Two friends could agree on who wins, so their duels bring half.
  const share = { win: 100, draw: 60, lose: 33 }[outcome] * (hard ? 1.5 : 1) * (mode === 'friend' ? 0.5 : 1)
  return { xp: Math.round(((40 + 4 * level) * share) / 100), ink: Math.round(((20 + level) * share) / 100) }
}

/** The first win of the day brings double ink. */
export const firstWin = (p: Progress, today: string): boolean => p.winDay !== today

/** Ink to get back up in a story battle: about what winning it brings. */
export const revivePrice = (battleLevel: number): number => 20 + battleLevel
