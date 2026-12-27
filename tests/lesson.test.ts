// The first lesson follows what the player does, one prompt after the other.
import { expect, test } from 'vitest'
import { newFight, type Fight, type FightEvent } from '../src/rules/fight.ts'
import { spellOf } from '../src/rules/spells.ts'
import { createCoach } from '../src/ui/story.ts'

const setup = () => {
  const fight = newFight([['ember'], ['ember', 'steam-veil']])
  const coach = createCoach()
  const shot = (spell: string) => ({ id: 1, side: 1 as const, spell, tier: 'steady' as const, power: 5, from: 0, lands: 9, rally: 0 })
  return {
    fight,
    tell: (...events: FightEvent[]) => coach(fight, events),
    cast: { type: 'windup', side: 0, spell: spellOf('ember'), tier: 'steady', surged: false, ticks: 15 } as FightEvent,
    blocked: { type: 'guarded', side: 0, shot: shot('ember'), broken: false } as FightEvent,
    parried: { type: 'parry', side: 0, shot: shot('ember'), back: true } as FightEvent,
    struck: { type: 'hit', side: 0, shot: shot('ember') } as FightEvent,
    hexed: { type: 'hit', side: 0, shot: shot('steam-veil') } as FightEvent,
  }
}

test('draw, block, throw back, read, and then nothing more', () => {
  const { fight, tell, cast, blocked, parried } = setup()
  expect(tell(blocked).step).toBe('draw')
  expect(tell({ ...cast, side: 1 } as FightEvent).step).toBe('draw')
  expect(tell(cast).step).toBe('block')
  expect(tell(blocked)).toEqual({ step: 'parry', miss: null })
  expect(tell(blocked)).toEqual({ step: 'parry', miss: 'early' })
  expect(tell(parried)).toEqual({ step: 'read', miss: null })
  fight.tick += 5 * 60
  expect(tell().step).toBe('read')
  fight.tick += 6 * 60
  expect(tell().step).toBe('over')
})

test('whoever throws the first strike back can block already', () => {
  const { tell, cast, parried } = setup()
  tell(cast)
  expect(tell(parried).step).toBe('read')
})

test('it says what went wrong, and moves on instead of nagging', () => {
  const { tell, cast, struck, hexed } = setup()
  tell(cast)
  for (let i = 0; i < 9; i++) expect(tell(hexed)).toEqual({ step: 'block', miss: 'hex' })
  for (let i = 0; i < 4; i++) expect(tell(struck)).toEqual({ step: 'block', miss: 'late' })
  expect(tell(struck).step).toBe('parry')
  for (let i = 0; i < 5; i++) tell(struck)
  expect(tell().step).toBe('read')
})

test('it is over with the duel', () => {
  const { fight, tell } = setup()
  ;(fight as Fight).outcome = 1
  expect(tell().step).toBe('over')
})
