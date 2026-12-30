import { readdirSync } from 'node:fs'
import { afterAll, expect, test, vi } from 'vitest'
import { soundOn, type Bank } from '../src/audio.ts'
import { SPELLS } from '../src/rules/spells.ts'
import type { Cue } from '../src/types.ts'

class Node {
  gain = { setTargetAtTime() {}, cancelScheduledValues() {} }
  connect(to: unknown) { return to }
}
vi.stubGlobal('GainNode', Node)
vi.stubGlobal('WaveShaperNode', Node)
afterAll(() => vi.unstubAllGlobals())

test('every sound the game asks for has a recording, and no recording is left over', () => {
  const asked = new Set<string>()
  const bank = { get: (name: string) => void asked.add(name) } as unknown as Bank
  const sound = soundOn({ currentTime: 0, destination: {} } as BaseAudioContext, bank)
  for (const spell of SPELLS) {
    sound.warn(spell)
    sound.launch(spell, 'perfect')
    if (spell.type !== 'ward') sound.impact(spell, 'perfect')
  }
  for (const tier of ['perfect', 'steady', 'fizzle'] as const) sound.verdict(tier)
  for (const yes of [true, false]) { sound.guard(yes); sound.blocked(yes) }
  for (const amount of [5, 20, 60]) sound.hurt(amount)
  for (const cue of ['heal', 'burn', 'jinx', 'drain', 'crumble', 'focus'] satisfies Cue[]) sound.cue(cue)
  for (const left of [3, 0]) sound.count(left)
  for (const result of ['win', 'lose', 'draw'] as const) sound.outcome(result)
  for (const mood of ['title', 'duel', 'tense'] as const) sound.music(mood)
  sound.charge(1); sound.slip(); sound.clash(); sound.parry(0); sound.press(); sound.learned()

  const files = readdirSync('src/sounds').map((file) => file.replace(/(\.\d)?\.mp3$/, ''))
  expect([...new Set(files)].sort()).toEqual([...asked].sort())
})
