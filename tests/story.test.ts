import { expect, test } from 'vitest'
import { BATTLES } from '../src/rules/ladder.ts'
import { CHAPTERS, SPEAKERS, STORY } from '../src/story.ts'

const IDS = [
  'prologue',
  ...['pip', 'marrow', 'quill', 'ondine', 'corvane', 'bramm', 'isaura', 'vesper'].flatMap((id) => [`${id}-1`, `${id}-2`, `${id}-3`, id]),
  'last-1', 'last-2', 'last',
]
const FRAGMENTS = [
  'Read me slowly', 'read me kindly', 'do not stop in the middle', 'lend me your voice',
  'to the very last word', 'and when you look up', 'from the page', 'I will be',
]
const all = IDS.flatMap((id) => (['before', 'after'] as const).flatMap((when) => (STORY[id]?.[when] ?? []).map((line, at) => ({ id, when, at, ...line }))))
const index = (id: string, when: 'before' | 'after') => all.findIndex((l) => l.id === id && l.when === when)
const plain = (text: string) => text.toLowerCase().replace(/[^a-z ]/g, '')

test('every battle has its scenes, and every chapter its title', () => {
  expect(Object.keys(STORY)).toEqual(IDS)
  expect(BATTLES.map((b) => b.id)).toEqual(IDS)
  expect(CHAPTERS).toHaveLength(10)
  expect(CHAPTERS.every((c) => c.title && c.learned)).toBe(true)
})

test('scenes stay short enough to be read', () => {
  expect(STORY.prologue.before.length).toBeLessThanOrEqual(3)
  for (const { id, kind } of BATTLES) {
    const { before, after } = STORY[id]
    const turning = kind === 'rival' || id === 'vesper-2' || kind === 'finale'
    const size = `${id}: ${before.length} before, ${after.length} after`
    expect(before.length >= 1 && before.length <= (turning ? 12 : 5), size).toBe(true)
    expect(after.length >= 1 && after.length <= (turning || id === 'prologue' ? 10 : 4), size).toBe(true)
  }
  expect(all.filter((l) => l.text.length > 110 || !l.text)).toEqual([])
})

test('every line has a known speaker and clean typography', () => {
  expect(all.filter((l) => l.who !== '' && !SPEAKERS[l.who])).toEqual([])
  const printed = [...all.map((l) => l.text), ...CHAPTERS.flatMap((c) => [c.title, c.learned]), ...Object.values(SPEAKERS)]
  expect(printed.filter((text) => /['"—–]|\.\.\./.test(text))).toEqual([])
})

test('the eight echoes carry the sentence, and Pip reads it out', () => {
  const chapters = IDS.filter((id) => id.endsWith('-1') && id !== 'last-1').map((id) => id.slice(0, -2))
  FRAGMENTS.forEach((words, i) => {
    const heard = all.filter((l) => l.who === 'echo' && l.when === 'after' && l.id.startsWith(chapters[i]) && plain(l.text) === plain(words))
    expect(heard, words).toHaveLength(1)
  })
  const sentence = plain(FRAGMENTS.join(' '))
  expect(plain(STORY['vesper-2'].after.filter((l) => l.who === 'pip').map((l) => l.text).join(' '))).toContain(sentence)
  // What the player tells Isaura, who knows the first seven.
  expect(plain(FRAGMENTS.slice(0, 7).join(' ')).split(' ')).toHaveLength(29)
  expect(STORY.isaura.before.map((l) => l.text)).toContain('Twenty-nine.')
})

test('Quill finishes one sentence, when it matters', () => {
  const lines = all.filter((l) => l.who === 'quill')
  const [last] = lines.splice(-1)
  expect(lines.filter((l) => !/^[^.!?]*…$/.test(l.text))).toEqual([])
  expect(last).toMatchObject({ id: 'last', when: 'after' })
  expect(last.text.endsWith('.')).toBe(true)
})

test('Vesper never says the last word before it wakes the page', () => {
  const said = all.findIndex((l) => l.who === 'vesper' && /\byou/i.test(l.text))
  expect(all[said].text).toBe('I am so proud of you.')
  expect(said).toBeGreaterThan(index('vesper', 'after'))
  expect(said).toBeLessThan(index('last-1', 'before'))
  expect(all.findIndex((l) => l.who === 'page')).toBeGreaterThan(said)
})
