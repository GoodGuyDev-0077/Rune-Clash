import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { Ranked } from '../server/ranked.ts'
import { relay } from '../server/relay.ts'
import { callFriend, findOpponent, type Friend, type Hand } from '../src/friend.ts'
import { IDLE, newFight, NO_POWER, type Power } from '../src/rules/fight.ts'
import { START_RATING } from '../src/rules/rank.ts'
import { newName } from '../src/save.ts'

// Node's own WebSocket doesn't say when a call was refused. Browsers do, and so does this one.
vi.stubGlobal('WebSocket', class extends WebSocket {
  constructor(url: string) {
    super(url)
    this.on('error', () => {})
  }
})

const hand = (spell: string, more: Partial<Hand> = {}): Hand =>
  ({ book: [spell], ready: false, name: newName(), level: 1, rating: START_RATING, power: NO_POWER, ...more })

/** Lets everybody with a ticket called rating_level in, and never has anything to say. */
const ladder: Ranked = {
  routes: {},
  redeem: async (ticket) => {
    const [rating, level] = ticket.split('_').map(Number)
    return rating ? { id: rating, side: { ...hand('ember', { rating, level }) } } : null
  },
  umpire: () => ({ hear: () => true, gone: () => false }),
}

let port = 0
let awake: { server: Server; line: ReturnType<typeof relay> } | null = null
async function wake(): Promise<void> {
  const server = createServer()
  awake = { server, line: relay(server, ladder) }
  await new Promise<void>((up) => server.listen(port, '127.0.0.1', up))
  port = (server.address() as AddressInfo).port
}
async function sleep(): Promise<void> {
  const { server, line } = awake!
  line.close()
  await new Promise((down) => server.close(down))
}
afterAll(sleep)

test('friends who call while the relay sleeps find each other once it wakes', async () => {
  await wake()
  await sleep()
  vi.stubGlobal('location', { origin: `http://127.0.0.1:${port}` })

  const host = callFriend('ABCDE', hand('fireball'))
  const seen: (string | null)[] = []
  host.changed = () => seen.push(host.status)
  await vi.waitFor(() => expect(seen).toContain(null), 5000) // refused, and it knows
  expect(host.over.aborted).toBe(false)

  await wake()
  await vi.waitFor(() => expect(host.status).toBe('Waiting for your friend…'), 5000)

  // Nobody came for so long that it fell asleep again.
  await sleep()
  await vi.waitFor(() => expect(host.status).toBe(null), 5000)
  const guest = callFriend('ABCDE', hand('ember'))
  await wake()
  await vi.waitFor(() => expect([host.theirs?.book, guest.theirs?.book]).toEqual([['ember'], ['fireball']]), 8000)

  // A relay that restarts is not a friend who leaves.
  await sleep()
  await vi.waitFor(() => expect(host.over.reason).toMatch(/connection/), 5000)
  expect(host.left).toBe(false)
}, 20000)

test('a friend who leaves is told apart from a broken line', async () => {
  await wake()
  const [host, guest] = [callFriend('FGHJK', hand('fireball')), callFriend('FGHJK', hand('ember'))]
  await vi.waitFor(() => expect(host.theirs && guest.theirs).toBeTruthy(), 5000)
  guest.hangUp()
  await vi.waitFor(() => expect(host.over.reason).toBe('Your friend has left.'), 5000)
  expect(host.left).toBe(true)
})

const meet = (pair: Friend[]) => vi.waitFor(() => expect(pair.every((p) => p.theirs)).toBe(true), 5000)

test('names, levels and powers arrive in both seats, and both start the same fight', async () => {
  const strong: Power = { health: 4, mana: 3, guard: 2, spells: { fireball: 3 } }
  const [a, b] = [hand('fireball', { level: 12, rating: START_RATING + 250, power: strong }), hand('ember', { level: 3, power: { ...NO_POWER, guard: 2 } })]
  const host = callFriend('KLMNP', a, 'Your opponent')
  await vi.waitFor(() => expect(host.status).toBe('Waiting for your opponent…'), 5000)
  const guest = callFriend('KLMNP', b, 'Your opponent')
  await meet([host, guest])
  expect(host.theirs).toEqual(b)
  expect(guest.theirs).toEqual(a)

  host.show({ ...a, ready: true })
  guest.show({ ...b, ready: true })
  await vi.waitFor(() => expect(host.duel && guest.duel).toBeTruthy(), 5000)
  for (const [me, them] of [[host, guest], [guest, host]]) {
    expect(me.duel!.fight.fighters[0]).toEqual(them.duel!.fight.fighters[1])
  }
  expect(host.duel!.fight.fighters.map((f) => f.fullHealth)).toEqual(newFight([a.book, b.book], { powers: [a.power, b.power] }).fighters.map((f) => f.fullHealth))
  expect(host.duel!.fight.fighters[0].levels).toEqual([3])
  // Long enough for the two to compare their fights twice.
  await vi.waitFor(() => {
    for (const p of [host, guest]) p.advance(4, () => IDLE, () => {})
    expect(Math.min(host.duel!.fight.tick, guest.duel!.fight.tick)).toBeGreaterThan(150)
  }, { timeout: 8000, interval: 10 })
  expect(host.over.aborted || guest.over.aborted).toBe(false)

  guest.hangUp()
  await vi.waitFor(() => expect(host.over.reason).toBe('Your opponent has left.'), 5000)
  expect(host.left).toBe(true)
}, 20000)

test('hands that no mage can have are refused, and that is nobody leaving', async () => {
  const wrong: Record<string, unknown>[] = [
    { name: '<b>Me</b>' }, { name: undefined }, { level: 0 }, { level: 1.5 }, { level: 31 }, { rating: '1000' }, { rating: START_RATING - 1 }, { rating: 10000 }, { rating: 1000.5 },
    { power: null }, { power: { ...NO_POWER, health: 1 } }, { power: { ...NO_POWER, spells: { fireball: 9 } } }, { book: ['nonsense'] }, { book: null },
  ]
  await Promise.all(wrong.map(async (part, i) => {
    const code = `WXY${'ABCDEFGHJKLMNPQR'[i]}2`
    const host = callFriend(code, hand('fireball'))
    await vi.waitFor(() => expect(host.status).toMatch(/Waiting/), 5000)
    const guest = callFriend(code, hand('ember', part as Partial<Hand>))
    await vi.waitFor(() => expect([host.over.reason, guest.over.aborted], JSON.stringify(part)).toEqual([expect.stringMatching(/no longer match/), true]), 5000)
    expect([host.theirs, host.left, guest.left]).toEqual([null, false, false])
  }))
}, 20000)

test('two strangers find each other, also when the relay was asleep, and whoever gives up gets null', async () => {
  await sleep()
  const over = new AbortController()
  let asked = 0
  const me = async () => ['bad', null, '1000_1'][Math.min(2, asked++)] // refused, then none at all, then a good one: every try asks again
  const both = [findOpponent(me, over.signal), findOpponent(async () => '1050_2', over.signal)]
  const alone = new AbortController()
  const nobody = findOpponent(async () => '5000_30', alone.signal)
  await new Promise((r) => setTimeout(r, 1500)) // refused at least once
  await wake()
  const [one, two] = await Promise.all(both)
  expect(one!.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/)
  expect(two!.code).toBe(one!.code)
  expect(two!.key).not.toBe(one!.key)
  const pair = [one!, two!].map(({ code, key }, i) => callFriend(code, hand(['fireball', 'ember'][i]), 'Your opponent', key))
  await meet(pair)
  pair.forEach((p) => p.hangUp())

  alone.abort()
  expect(await nobody).toBe(null)
  expect(await findOpponent(me, AbortSignal.abort())).toBe(null)
  await expect(findOpponent(async () => { throw new Error('You are banned') }, over.signal)).rejects.toThrow('banned')
  await sleep()
  const asleep = new AbortController()
  const waiting = findOpponent(me, asleep.signal)
  setTimeout(() => asleep.abort(), 300)
  expect(await waiting).toBe(null)
  await wake()
}, 20000)
