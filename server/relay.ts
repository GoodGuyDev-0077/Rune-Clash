// Passes messages between the two players of a room. It never looks inside them: each game checks what it receives.
// Strangers find each other in a line next to the rooms, and are sent into a room together.
import { randomInt } from 'node:crypto'
import { createSocket } from 'node:dgram'
import type { Server } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import type { Ranked } from './ranked.ts'

const ROOM = /^\/duel\/([A-HJ-NP-Z2-9]{5})$/
const MAX_ROOMS = 1000
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // what ROOM allows
/** Which game, rating and level: only the same game can play itself. */
const MATCH = /^\/match\/([a-z0-9]{1,16})\/(\d{1,4})\/([1-9]\d?)$/
const MAX_WAITING = 200
/** How far apart two players may be, in rating: at once, and more for every second that one of them has waited. */
const GAP = 100
const GAP_PER_SECOND = 25
/** What a level counts for, in rating. Levels make a mage stronger online as well. */
const LEVEL = 40
/** Messages a second. A game sends one per frame. */
const MAX_RATE = 300
/** Bytes kept for a player who has stopped reading, before they are cut off. A second of a duel is a few hundred. */
const MAX_BEHIND = 64 * 1024
/** Seconds. A phone that fell asleep must not hold its room for long. */
const HEARTBEAT = 5

/** How a socket closes when the player leaves: by the game, or with the page. Anything else is a line that broke or a duel that failed. */
const HUNG_UP = [1000, 1001, 1005]

type Player = { socket: WebSocket; sent: number; alive: boolean }
type Seeker = Player & { build: string; rating: number; level: number; since: number }

/**
 * Notices from the relay itself start with "!": open, here 0, here 1, full, match CODE, and once the other is gone, left
 * when they hung up or lost when their line broke.
 */
export function relay(server: Pick<Server, 'on' | 'address' | 'listenerCount'>, _ladder?: Ranked): { close(): void; online(): { rooms: number; waiting: number } } {
  const rooms = new Map<string, Player[]>()
  const waiting = new Set<Seeker>()
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 })

  server.on('upgrade', (request, socket, head) => {
    const code = ROOM.exec(request.url ?? '')?.[1]
    const seeker = MATCH.exec(request.url ?? '')
    if (!code && !seeker) {
      // Vite has its own socket on the same server. Without Vite nobody would ever answer this one.
      if (server.listenerCount('upgrade') === 1) socket.destroy()
      return
    }
    const local = /^(localhost|127\.)/.test(request.headers.host ?? '')
    sockets.handleUpgrade(request, socket, head, (opened) => {
      opened.on('error', () => opened.terminate())
      if (code) enter(opened, code, local)
      else if (seeker) queue(opened, seeker[1], Number(seeker[2]), Number(seeker[3]))
    })
  })

  /** Stands in line until pair() finds somebody. */
  function queue(socket: WebSocket, build: string, rating: number, level: number): void {
    if (waiting.size >= MAX_WAITING) {
      socket.send('!full')
      return socket.close()
    }
    const player: Seeker = { socket, sent: 0, alive: true, build, rating, level, since: seconds }
    waiting.add(player)
    socket.on('pong', () => { player.alive = true })
    socket.on('message', () => socket.terminate()) // there is nothing to say yet
    socket.on('close', () => waiting.delete(player))
  }

  /** Sends everybody who has a fitting opponent into a room with them, the closest first. */
  function pair(): void {
    const line = [...waiting].filter(({ socket }) => socket.readyState === socket.OPEN)
    const pairs: { a: Seeker; b: Seeker; gap: number }[] = []
    for (const [i, a] of line.entries()) for (const b of line.slice(i + 1)) {
      const gap = Math.abs(a.rating - b.rating) + LEVEL * Math.abs(a.level - b.level)
      if (a.build === b.build && gap <= GAP + GAP_PER_SECOND * (seconds - Math.min(a.since, b.since))) pairs.push({ a, b, gap })
    }
    for (const { a, b } of pairs.sort((p, q) => p.gap - q.gap)) {
      if (!waiting.has(a) || !waiting.has(b)) continue
      const code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
      for (const player of [a, b]) {
        waiting.delete(player)
        player.socket.send(`!match ${code}`)
        player.socket.close()
      }
    }
  }

  /** Whoever comes first waits for the other. */
  function enter(socket: WebSocket, code: string, local: boolean): void {
    const room = rooms.get(code) ?? []
    if (room.length > 1 || (!room.length && rooms.size >= MAX_ROOMS)) {
      socket.send('!full')
      return socket.close()
    }
    const player: Player = { socket, sent: 0, alive: true }
    room.push(player)
    rooms.set(code, room)
    socket.on('pong', () => { player.alive = true })
    socket.on('message', (data, binary) => {
      const text = data.toString()
      if (binary || text[0] === '!' || ++player.sent > MAX_RATE) return socket.terminate()
      const other = room.find((p) => p !== player)?.socket
      if (other && other.bufferedAmount > MAX_BEHIND) return other.terminate()
      other?.send(text)
    })
    socket.on('close', (why) => {
      if (rooms.get(code) === room) rooms.delete(code)
      for (const { socket: friend } of room) if (friend.readyState === friend.OPEN) {
        friend.send(HUNG_UP.includes(why) ? '!left' : '!lost')
        friend.close()
      }
    })
    if (room.length === 2) room.forEach((p, seat) => p.socket.send(`!here ${seat}`))
    else if (local) homeAddress().then((home) => socket.send(`!open ${home}`))
    else socket.send('!open')
  }

  /** Where others on the same Wi-Fi find this computer, for whoever opened the game as localhost. Empty if they can't. */
  function homeAddress(): Promise<string> {
    const at = server.address()
    return new Promise((found) => {
      if (!at || typeof at === 'string' || !['::', '0.0.0.0'].includes(at.address)) return found('')
      const probe = createSocket('udp4')
      const answer = (host: string) => { probe.close(); found(host) }
      probe.on('error', () => answer(''))
      // Sends nothing: it only asks the system which of its addresses leads outside.
      probe.connect(53, '192.0.2.1', () => answer(`http://${probe.address().address}:${at.port}`))
    })
  }

  let seconds = 0
  const beat = setInterval(() => {
    const check = ++seconds % HEARTBEAT === 0
    pair()
    for (const player of [...rooms.values(), ...waiting].flat()) {
      player.sent = 0
      if (!check) continue
      if (!player.alive) player.socket.terminate()
      player.alive = false
      player.socket.ping()
    }
  }, 1000)
  beat.unref()
  return {
    online: () => ({ rooms: rooms.size, waiting: waiting.size }),
    close() {
      clearInterval(beat)
      for (const client of sockets.clients) client.terminate()
      sockets.close()
    },
  }
}
