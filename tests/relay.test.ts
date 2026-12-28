import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import { relay } from '../server/relay.ts'

const server = createServer()
let line: ReturnType<typeof relay>
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] }) // the relay's seconds pass when a test says so
  line = relay(server)
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up))
})
afterAll(() => {
  line.close()
  server.close()
})

const seconds = (n: number) => vi.advanceTimersByTime(n * 1000)

function dial(code: string, path = `/duel/${code}`) {
  const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
  const got: string[] = []
  const hear: (() => void)[] = []
  let closed = false
  socket.on('message', (data) => { got.push(String(data)); hear.splice(0).forEach((f) => f()) })
  socket.on('close', () => { closed = true; hear.splice(0).forEach((f) => f()) })
  socket.on('error', () => {})
  const until = async (done: () => boolean) => { while (!done()) await new Promise<void>((r) => hear.push(r)) }
  return { socket, got, room: () => got.find((g) => g.startsWith('!match'))?.slice(7), heard: (text: string) => until(() => got.some((g) => g.startsWith(text))), ended: () => until(() => closed) }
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
    await new Promise((r) => setTimeout(r, 150))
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
async function queue(...who: [build: string, rating: number, level: number][]): Promise<Dialled[]> {
  const line = who.map((w) => dial('', `/match/${w.join('/')}`))
  await Promise.all(line.map(({ socket }) => new Promise((r) => socket.once('open', r))))
  return line
}
/** Seconds pass one by one, with time for these players to answer the heartbeat and to hear what the relay says. */
async function pass(n: number, line: Dialled[]): Promise<void> {
  while (n--) {
    seconds(1)
    await Promise.all(line.map(({ socket }) => new Promise((r) => { socket.once('pong', r); socket.ping() })))
  }
}
async function leave(line: Dialled[]): Promise<void> {
  for (const { socket } of line) socket.close()
  await Promise.all(line.map((p) => p.ended()))
}

test('the closest are paired, two pairs at once, each in a room of their own', async () => {
  const [a, b, c, d] = await queue(['x1', 1000, 1], ['x1', 1080, 1], ['x1', 1010, 1], ['x1', 1095, 1])
  seconds(1)
  await Promise.all([a, b, c, d].map((p) => p.ended()))
  expect(a.room()).toMatch(/^[A-HJ-NP-Z2-9]{5}$/)
  expect(c.room()).toBe(a.room())
  expect(d.room()).toBe(b.room())
  expect(b.room()).not.toBe(a.room())
  const first = dial(a.room()!)
  await first.heard('!open')
  const second = dial(a.room()!)
  await Promise.all([first.heard('!here 0'), second.heard('!here 1')])
})

test('the gap widens with the wait, and levels count', async () => {
  const [one, high] = await queue(['x1', 1000, 1], ['x1', 1000, 9]) // eight levels, so 320 apart
  await pass(8, [one, high])
  expect([one.room(), high.room()]).toEqual([undefined, undefined])
  const [late] = await queue(['x1', 1310, 1])
  seconds(1)
  await Promise.all([one.ended(), late.ended()]) // 310 apart: closer than the one who was there first
  expect(late.room()).toBe(one.room())
  expect(high.room()).toBe(undefined)
  await leave([high])
})

test('different builds never meet', async () => {
  const line = await queue(['x1', 1000, 1], ['x2', 1000, 1])
  await pass(30, line)
  expect(line.map((p) => p.got)).toEqual([[], []])
  await leave(line)
})

test('who left, talked or fell silent is out of the line', async () => {
  const [gone, loud, dead] = await queue(['x3', 1000, 1], ['x4', 1000, 1], ['x5', 1000, 1])
  gone.socket.close()
  loud.socket.send('x')
  await Promise.all([gone.ended(), loud.ended()])
  dead.socket.pause() // hears no heartbeat, so it can't answer
  seconds(10)
  const late = await queue(['x3', 1000, 1], ['x4', 1000, 1], ['x5', 1000, 1])
  await pass(2, late)
  expect(late.map((p) => p.got)).toEqual([[], [], []])
  dead.socket.resume()
  await dead.ended()
  await leave(late)
})

test('the line has an end, and malformed calls never get into it', async () => {
  for (const path of ['', '/x1', '/x1/1000', '/x1/1000/0', '/x1/1000/100', '/x1/10000/1', '/x1/-5/1', '/x1/1e3/1', '/x-1/1000/1', '/x1/1000/1/', `/${'x'.repeat(17)}/1000/1`]) {
    let opened = false
    const wrong = dial('', `/match${path}`)
    wrong.socket.on('open', () => { opened = true })
    await wrong.ended()
    expect(opened, path).toBe(false)
  }
  const line = await queue(...Array.from({ length: 200 }, (_, i): [string, number, number] => [`b${i}`, 1000, 1]))
  const extra = dial('', '/match/b0/1000/1')
  await extra.heard('!full')
  await extra.ended()
  await leave([line[0]])
  const [next] = await queue(['b1', 1000, 1])
  seconds(1)
  await next.ended()
  expect(next.room()).toBeTruthy()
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
