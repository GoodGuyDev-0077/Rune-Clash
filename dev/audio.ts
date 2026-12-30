// Every sound as a button, played the way a duel plays it. Buttons work once the recordings have loaded.
import { loadBank, soundOn, type Bank } from '../src/audio.ts'
import { SPELLS } from '../src/rules/spells.ts'

type S = ReturnType<typeof soundOn>
const bank: Bank = new Map()
let sound: S | undefined

const groups: Record<string, [string, (s: S) => void][]> = {
  Music: (['title', 'duel', 'tense', null] as const).map((mood) => [mood ?? 'stop', (s) => s.music(mood)]),
  'Spells: launch': SPELLS.map((spell) => [spell.name, (s) => s.launch(spell, 'perfect')]),
  'Spells: hit': SPELLS.filter((spell) => spell.type !== 'ward').map((spell) => [spell.name, (s) => s.impact(spell, 'perfect')]),
  'The rival is about to cast': ['ember', 'meteor', 'stone-wall', 'obsidian-aegis', 'quagmire', 'maelstrom'].map((id) => {
    const spell = SPELLS.find((s) => s.id === id)!
    return [`${spell.type}, ${spell.weight === 'grand' ? 'grand' : 'normal'}`, (s) => s.warn(spell)]
  }),
  'Your rune': [
    ['charge', (s) => { s.charge(1); setTimeout(() => s.charge(0), 2500) }],
    ['perfect', (s) => s.verdict('perfect')], ['steady', (s) => s.verdict('steady')], ['fizzle', (s) => s.verdict('fizzle')], ['no match', (s) => s.slip()],
  ],
  Defence: [
    ['guard up', (s) => s.guard(true)], ['guard down', (s) => s.guard(false)], ['blocked', (s) => s.blocked(false)], ['shield broken', (s) => s.blocked(true)],
    ...[0, 1, 2, 3, 4].map((n): [string, (s: S) => void] => [`parry ${n + 1}`, (s) => s.parry(n)]), ['spells collide', (s) => s.clash()],
    ['small hit', (s) => s.hurt(5)], ['heavy hit', (s) => s.hurt(20)], ['last hit', (s) => s.hurt(60)],
  ],
  Effects: (['heal', 'burn', 'jinx', 'drain', 'crumble', 'focus'] as const).map((kind) => [kind, (s) => s.cue(kind)]),
  'Around the duel': [
    ['button', (s) => s.press()], ['3, 2, 1', (s) => s.count(3)], ['Duel!', (s) => s.count(0)], ['new page', (s) => s.learned()],
    ['win', (s) => s.outcome('win')], ['lose', (s) => s.outcome('lose')], ['draw', (s) => s.outcome('draw')],
  ],
}

for (const [title, buttons] of Object.entries(groups)) {
  const heading = document.createElement('h2')
  heading.textContent = title
  document.body.append(heading)
  for (const [label, play] of buttons) {
    const button = document.createElement('button')
    button.textContent = label
    button.onclick = () => play((sound ??= soundOn(new AudioContext(), bank)))
    document.body.append(button)
  }
}
await loadBank(bank, () => sound?.refresh())
Object.assign(window, { bank, soundOn, SPELLS, ready: true })
