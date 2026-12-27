// The rating behind ranked duels, and the rank it stands for.

const NAMES = ['Apprentice', 'Adept', 'Magister', 'Archmage', 'Ninth Circle']
/** Nobody falls below where everybody begins. */
export const START_RATING = 1000
export const MAX_RATING = 9999
const STEP = 80
const ARCHMAGE = START_RATING + 9 * STEP
const TOP = START_RATING + 12 * STEP
/** Twice what a win over an equal brings. */
const STAKES = 40

/** progress: 0 to 1 on the way to the next step. The last rank has no steps, and is always full. */
export function rankOf(rating: number): { name: string; step: 1 | 2 | 3 | null; progress: number } {
  if (rating >= TOP) return { name: NAMES[4], step: null, progress: 1 }
  const steps = Math.max(0, rating - START_RATING) / STEP
  const whole = Math.floor(steps)
  return { name: NAMES[Math.floor(whole / 3)], step: (1 + (whole % 3)) as 1 | 2 | 3, progress: steps - whole }
}

/** The new rating. It always starts from the rating before the duel, so a loss noted in advance can simply be replaced. */
export function rated(mine: number, theirs: number, outcome: 'win' | 'lose' | 'draw', bot: boolean): number {
  const expected = 1 / (1 + 10 ** ((theirs - mine) / 400))
  let change = STAKES * ({ win: 1, draw: 0.5, lose: 0 }[outcome] - expected)
  // Below Archmage a loss costs half, so that whoever wins every second duel still climbs.
  if (change < 0 && mine < ARCHMAGE) change /= 2
  if (bot) change /= 2
  change = outcome === 'win' ? Math.max(1, Math.round(change)) : Math.round(change)
  return Math.min(MAX_RATING, Math.max(START_RATING, mine + change))
}

/** How well the computer plays when it stands in for an opponent of this rating, 0 to 1. */
export const skillAt = (rating: number): number =>
  0.1 + 0.9 * Math.min(1, Math.max(0, (rating - START_RATING) / (TOP - START_RATING)))
