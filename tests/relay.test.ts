import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { Contender, Ended, Ranked } from '../server/ranked.ts'
import { relay } from '../server/relay.ts'

const server = createServer()
let line: ReturnType<typeof relay>
/** Tickets say who holds them: id_rating_level. The umpire hears everything, and "foul", "over" or "late" end the duel. */
const heard: unknown[] = []
let watched: [Contender, Contender] | null = null
let redeemed = 0
const ladder: Ranked = {
  routes: {},
  redeem: async (ticket) => {
    redeemed++
    if (ticket === 'closed') throw new Error('no database')
    const [id, rating, level] = ticket.split('_').map(Number)
    return rating ? { id, side: { name: 'A', rating, level, book: ['ember'], power: { health: 0, mana: 0, guard: 0, spells: {} } } } : null
  },
  umpire: (players, over) => {
    watched = players
    let ended = false
    const end = (how: Ended) => { ended = true; setTimeout(() => over(how, ['!rated {"a":0}', '!unrated']), 20) }
    return {
      hear(seat, text) {
        heard.push([seat, text])
        if (text === 'over') end('done')
        if (text === 'foul') end('broken')
        return text !== 'foul'
      },
      gone(seat, hungUp) {
        heard.push([seat, hungUp])
        if (ended) return false
        end(hungUp ? 'left' : 'broken')
        return true
      },
    }
  },
}
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] }) // the relay's seconds pass when a test says so
  line = relay(server, ladder)
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up))
})
afterAll(() => {
  line.close()
  server.close()
})

/** Not vi.waitFor(): that would let the relay's seconds pass. */
const soon = async (done: () => boolean) => { while (!done()) await new Promise((r) => setTimeout(r, 5)) }
const seconds = (n: number) => vi.advanceTimersByTime(n * 1000)

function dial(code: string, path = `/duel/${code}`) {
  const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
  socket.setMaxListeners(0)
  const got: string[] = []
  const hear: (() => void)[] = []
  let closed = false
  socket.on('message', (data) => { got.push(String(data)); hear.splice(0).forEach((f) => f()) })
  socket.on('close', () => { closed = true; hear.splice(0).forEach((f) => f()) })
  socket.on('error', () => {})
  const until = async (done: () => boolean) => { while (!done()) await new Promise<void>((r) => hear.push(r)) }
  return { socket, got, room: () => got.find((g) => g.startsWith('!match'))?.split(' ')[1], seat: () => got.find((g) => g.startsWith('!match'))!.split(' ').slice(1).join('/'), heard: (text: string) => until(() => got.some((g) => g.startsWith(text))), ended: () => until(() => closed) }
}

test('two players meet, talk, and hear when the other leaves', async () => {
  const first = dial('ABCDE')
  await first.heard('!open')
  const second = dial('ABCDE')
  await Promise.all([first.heard('!here 0'), second.heard('!here 1')])
  first.socket.send('{"ping":1}')
  await second.heard('{"ping":1}')
  second.socket.send('[1,2]')
  await first.heard('[1,2]')
  const third = dial('ABCDE')
  await third.heard('!full')
  await third.ended()
  second.socket.close()
  await first.heard('!left')
  await first.ended()
  await dial('ABCDE').heard('!open') // the code can be used again
})

test('wrong codes, forged notices and floods are cut off', async () => {
  const host = dial('FGHJK')
  await host.heard('!open')
  const guest = dial('FGHJK')
  await guest.heard('!here')
  guest.socket.send('!here 0')
  await guest.ended()
  expect(host.got.filter((g) => g.startsWith('!here'))).toEqual(['!here 0'])

  const loud = dial('LMNPQ')
  await loud.heard('!open')
  for (let i = 0; i < 400; i++) loud.socket.send('x')
  await loud.ended()

  // Someone who stops reading is cut off before what they missed fills the memory.
  const [deaf, talker] = [dial('PQRST'), dial('PQRST')]
  await Promise.all([deaf.heard('!here'), talker.heard('!here')])
  deaf.socket.pause()
  let cutOff = false
  void talker.heard('!lost').then(() => { cutOff = true })
  // Fewer seconds than a heartbeat takes, or that would cut them off instead.
  for (let second = 0; second < 5 && !cutOff; second++) {
    for (let i = 0; i < 290; i++) talker.socket.send('x'.repeat(4000))
    await new Promise((r) => setTimeout(r, 400))
    seconds(1)
  }
  expect(cutOff).toBe(true)

  let refused = false
  server.once('upgrade', (_, socket) => { refused = true; socket.destroy() }) // what the relay leaves alone
  await dial('abc').ended()
  expect(refused).toBe(true)
  await dial('abc').ended() // and with nobody else there to answer, it hangs up itself
})

type Dialled = ReturnType<typeof dial>
/** Several players who are all in the line once this resolves. */
async function queue(...who: [id: number, rating: number, level: number][]): Promise<Dialled[]> {
  const before = redeemed
  const dialled = who.map((w) => dial('', `/match/${w.join('_')}`))
  await soon(() => redeemed === before + who.length && dialled.every(({ socket }) => socket.readyState !== WebSocket.CONNECTING))
  return dialled
}
/** Seconds pass one by one, with time for these players to answer the heartbeat and to hear what the relay says. */
async function pass(n: number, line: Dialled[]): Promise<void> {
  while (n--) {
    seconds(1)
    await Promise.all(line.map(({ socket }) => socket.readyState === WebSocket.OPEN && new Promise((r) => { socket.once('pong', r).once('close', r); socket.ping() })))
  }
}
async function leave(line: Dialled[]): Promise<void> {
  for (const { socket } of line) socket.close()
  await Promise.all(line.map((p) => p.ended()))
}

test('the closest are paired, two pairs at once, each in a room of their own', async () => {
  const [a, b, c, d] = await queue([1, 1000, 1], [2, 1080, 1], [3, 1010, 1], [4, 1095, 1])
  seconds(1)
  await Promise.all([a, b, c, d].map((p) => p.ended()))
  expect(a.room()).toMatch(/^[A-HJ-NP-Z2-9]{5}$/)
  expect(c.room()).toBe(a.room())
  expect(d.room()).toBe(b.room())
  expect(b.room()).not.toBe(a.room())
  const first = dial(a.seat())
  await first.heard('!open')
  const second = dial(c.seat())
  await Promise.all([first.heard('!here 0'), second.heard('!here 1')])
  expect(watched!.map((p) => p.id)).toEqual([1, 3])
})

test('the gap widens with the wait, and levels count', async () => {
  const [one, high] = await queue([1, 1000, 1], [2, 1000, 9]) // eight levels, so 320 apart
  await pass(8, [one, high])
  expect([one.room(), high.room()]).toEqual([undefined, undefined])
  const [late] = await queue([3, 1310, 1])
  seconds(1)
  await Promise.all([one.ended(), late.ended()]) // 310 apart: closer than the one who was there first
  expect(late.room()).toBe(one.room())
  expect(high.room()).toBe(undefined)
  await leave([high])
})

test('nobody meets themselves, also not from two tabs', async () => {
  const line = await queue([1, 1000, 1], [1, 1000, 1])
  await pass(30, line)
  expect(line.map((p) => p.got)).toEqual([[], []])
  const [other] = await queue([2, 1000, 1])
  seconds(1)
  await other.ended()
  expect(line.map((p) => p.room()).filter(Boolean)).toEqual([other.room()])
  await leave(line)
})

test('who left, talked or fell silent is out of the line', async () => {
  const [gone, loud, dead] = await queue([3, 1000, 1], [4, 5000, 1], [5, 9000, 1])
  gone.socket.close()
  loud.socket.send('x')
  await Promise.all([gone.ended(), loud.ended()])
  dead.socket.pause() // hears no heartbeat, so it can't answer
  seconds(10)
  const late = await queue([3, 1000, 1], [4, 5000, 1], [5, 9000, 1])
  await pass(2, late)
  expect(late.map((p) => p.got)).toEqual([[], [], []])
  dead.socket.resume()
  await dead.ended()
  await leave(late)
})

test('the line has an end, and malformed calls never get into it', async () => {
  for (const path of ['', '/', '/x1/1000/1', '/a.b', '/abc/', `/${'x'.repeat(65)}`]) {
    let opened = false
    const wrong = dial('', `/match${path}`)
    wrong.socket.on('open', () => { opened = true })
    await wrong.ended()
    expect(opened, path).toBe(false)
  }
  for (const ticket of ['nobody', 'closed']) {
    const wrong = dial('', `/match/${ticket}`)
    await wrong.heard('!no')
    await wrong.ended()
  }
  const line = await queue(...Array.from({ length: 200 }, (): [number, number, number] => [1, 1000, 1]))
  const extra = dial('', '/match/2_1000_1')
  await extra.heard('!full')
  await extra.ended()
  await leave([line[0]])
  const [next] = await queue([2, 1000, 1])
  seconds(1)
  await next.ended()
  expect(next.room()).toBe(line[1].room())
  await leave(line)
})

test('hanging up and a broken line sound different to the other side', async () => {
  const ways: [string, (s: WebSocket) => void][] = [['!left', (s) => s.close()], ['!left', (s) => s.close(1001)], ['!lost', (s) => s.close(4000)], ['!lost', (s) => s.terminate()]]
  for (const [notice, end] of ways) {
    const first = dial('RSTUV')
    await first.heard('!open')
    const second = dial('RSTUV')
    await second.heard('!here')
    end(second.socket)
    await first.heard(notice)
    await first.ended()
  }
})

/** Two who have found each other, in their ranked room. */
async function ranked(): Promise<[Dialled, Dialled]> {
  const [a, b] = await queue([1, 1000, 1], [2, 1000, 1])
  seconds(1)
  await Promise.all([a.ended(), b.ended()])
  const pair: [Dialled, Dialled] = [dial(a.seat()), dial(b.seat())]
  await Promise.all(pair.map((p) => p.heard('!here')))
  if (pair[0].got.includes('!here 1')) pair.reverse()
  heard.length = 0
  return pair
}

test('a ranked room opens only with its two keys, each for one seat', async () => {
  const [a, b] = await queue([1, 1000, 1], [2, 1000, 1])
  seconds(1)
  await Promise.all([a.ended(), b.ended()])
  const first = dial(a.seat())
  await first.heard('!open')
  for (const [path, answer] of [[a.room()!, '!full'], [`${a.room()}/guess`, '!no'], [a.seat(), '!no'], [`ABCDE/${a.seat().split('/')[1]}`, '!no']]) {
    const wrong = dial(path)
    await wrong.heard(answer)
    await wrong.ended()
  }
  // Whoever lost their line while alone can come back.
  first.socket.terminate()
  await first.ended()
  for (let back; back?.got[0] !== '!open';) {
    back = dial(a.seat())
    await Promise.race([back.heard('!open'), back.ended()])
  }
  const second = dial(b.seat())
  await second.heard('!here 1')
  expect(watched!.map((p) => p.id)).toEqual([1, 2])
})

test('the umpire hears everything first, and both hear how it went before the line closes', async () => {
  const [a, b] = await ranked()
  a.socket.send('[1]')
  await b.heard('[1]')
  b.socket.send('over')
  await Promise.all([a.heard('!rated {"a":0}'), b.heard('!unrated')])
  a.socket.send('[2]') // the other one may still be behind
  await b.heard('[2]')
  a.socket.close()
  await a.ended()
  b.socket.ping()
  await new Promise((r) => b.socket.once('pong', r))
  expect([b.got.at(-1), b.socket.readyState]).toEqual(['[2]', WebSocket.OPEN]) // nobody spoils the last blow
  expect(heard).toEqual([[0, '[1]'], [1, 'over'], [0, '[2]'], [0, true]])
  const { rooms } = line.online()
  b.socket.close()
  await b.ended()
  await soon(() => line.online().rooms === rooms - 1)
})

test('a foul is not passed on, and who leaves or breaks is told apart', async () => {
  for (const [act, last] of [[(s: WebSocket) => s.send('foul'), '!lost'], [(s: WebSocket) => s.close(), '!left'], [(s: WebSocket) => s.close(4000), '!lost'], [(s: WebSocket) => s.terminate(), '!lost']] as const) {
    const [a, b] = await ranked()
    act(a.socket)
    await b.ended()
    expect(b.got.slice(-2)).toEqual(['!unrated', last])
    expect(b.got).not.toContain('foul')
  }
})

test('ranked rooms close by themselves, whether nobody comes, nobody ends it or nobody leaves', async () => {
  seconds(700) // whatever the tests before have left
  await soon(() => line.online().rooms === 0)
  const before = 0
  const [a, b] = await queue([1, 1000, 1], [2, 1000, 1])
  seconds(1)
  await Promise.all([a.ended(), b.ended()])
  const alone = dial(a.seat())
  await alone.heard('!open')
  expect(line.online().rooms).toBe(before + 1)
  await pass(32, [alone])
  await alone.ended()
  expect(line.online().rooms).toBe(before)

  const slow = await ranked()
  await pass(602, slow)
  await Promise.all(slow.map((p) => p.ended()))
  expect(slow.map((p) => p.got.at(-1))).toEqual(['!lost', '!lost'])

  const done = await ranked()
  done[0].socket.send('over')
  await Promise.all([done[0].heard('!rated'), done[1].heard('!unrated')])
  await pass(32, done)
  await Promise.all(done.map((p) => p.ended()))
  expect(line.online().rooms).toBe(before)
}, 60_000)
