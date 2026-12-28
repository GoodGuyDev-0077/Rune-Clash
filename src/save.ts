// What the player has achieved, kept between visits. Nothing read back is trusted.
import { portal } from './portal.ts'
import { cleanProgress, VERSION } from './progress.ts'
import type { Progress } from './types.ts'

export { newName, spellIds, validName } from './progress.ts'

const KEY = 'runeclash.save'
/** Where games before the story kept theirs, which don't know version 2 and would write over it. */
const OLD_KEY = 'runeclash.progress'

export function loadProgress(): Progress {
  let raw: Record<string, any> | null = null
  try {
    raw = JSON.parse(portal.store.getItem(KEY) ?? portal.store.getItem(OLD_KEY) ?? 'null')
  } catch {} // blocked or broken storage: start fresh
  return cleanProgress(raw)
}

/** src/account.ts listens here, and passes every save on. */
export const saves = { changed() {} }

export function saveProgress(progress: Progress): void {
  try {
    portal.store.setItem(KEY, JSON.stringify({ version: VERSION, ...progress }))
  } catch {} // blocked or full: progress still holds for this visit
  saves.changed()
}
