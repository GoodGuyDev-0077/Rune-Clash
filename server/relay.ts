// Passes messages between the two players of a room. It never looks inside them: each game checks what it receives.
// Strangers find each other in a line next to the rooms, and are sent into a room together. There an umpire listens: see ranked.ts.
import { randomBytes, randomInt } from 'node:crypto'
import { createSocket } from 'node:dgram'
import type { Server } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import type { Contender, Ranked, Umpire } from './ranked.ts'

/** A friend's room, or with a key, a seat in a ranked one. */
const ROOM = /^\/duel\/([A-HJ-NP-Z2-9]{5})(?:\/([\w-]{1,64}))?$/
const MAX_ROOMS = 1000
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // what ROOM allows
/** With a ticket from /api/ranked/ticket. */
const MATCH = /^\/match\/([\w-]{1,64})$/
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
/** Seconds that a ranked room waits for both players, that a duel in it can take, and that is left to hear how it went. */
const TURN_UP = 30
const LONGEST = 600
const LINGER = 30
/** Seconds. A phone that fell asleep must not hold its room for long. */
const HEARTBEAT = 5

/** How a socket closes when the player leaves: by the game, or with the page. Anything else is a line that broke or a duel that failed. */
const HUNG_UP = [1000, 1001, 1005]

type Player = { socket: WebSocket; sent: number; alive: boolean }
type Seeker = Player & { who: Contender; since: number }
type Room = { players: Player[]; ranked: null | {
  /** Whose seat each key opens, until they take it. */
  keys: Map<string, Contender>
  /** Who the players are, in the same order. */
  seats: Contender[]
  /** From the moment both are there. */
  umpire: Umpire | null
  /** The second in which the room is closed, whatever happens in it. */
  until: number
} }

/**
 * Notices from the relay itself start with "!": open, here 0, here 1, full, no (a ticket or key that isn't good), match CODE KEY,
 * and once the other is gone, left when they hung up or lost when their line broke. In a ranked room rated or unrated comes before that.
 */
export function relay(server: Pick<Server, 'on' | 'address' | 'listenerCount'>, ladder?: Ranked): { close(): void; online(): { rooms: number; waiting: number } } {
  const rooms = new Map<string, Room>()
  const waiting = new Set<Seeker>()
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 })

  server.on('upgrade', (request, socket, head) => {
    const [, code, key] = ROOM.exec(request.url ?? '') ?? []
    const ticket = MATCH.exec(request.url ?? '')?.[1]
    if (!code && !ticket) {
      // Vite has its own socket on the same server. Without Vite nobody would ever answer this one.
      if (server.listenerCount('upgrade') === 1) socket.destroy()
      return
    }
    const local = /^(localhost|127\.)/.test(request.headers.host ?? '')
    sockets.handleUpgrade(request, socket, head, (opened) => {
      opened.on('error', () => opened.terminate())
      if (ticket) void queue(opened, ticket)
      else if (key) takeSeat(opened, code, key)
      else enter(opened, code, local)
    })
  })

  function refuse(socket: WebSocket, notice: '!full' | '!no'): void {
    socket.send(notice)
    socket.close()
  }

  /** Stands in line until pair() finds somebody. */
  async function queue(socket: WebSocket, ticket: string): Promise<void> {
    if (waiting.size >= MAX_WAITING) return refuse(socket, '!full')
    socket.on('message', () => socket.terminate()) // there is nothing to say yet
    const who = await ladder?.redeem(ticket).catch((error: Error) => console.error('ticket:', error.message))
    if (socket.readyState !== socket.OPEN) return
    if (!who) return refuse(socket, '!no')
    const player: Seeker = { socket, sent: 0, alive: true, who, since: seconds }
    waiting.add(player)
    socket.on('pong', () => { player.alive = true })
    socket.on('close', () => waiting.delete(player))
  }

  /** Sends everybody who has a fitting opponent into a room with them, the closest first. */
  function pair(): void {
    const line = [...waiting].filter(({ socket }) => socket.readyState === socket.OPEN)
    const pairs: { a: Seeker; b: Seeker; gap: number }[] = []
    for (const [i, a] of line.entries()) for (const b of line.slice(i + 1)) {
      const [me, them] = [a.who.side, b.who.side]
      const gap = Math.abs(me.rating - them.rating) + LEVEL * Math.abs(me.level - them.level)
      if (a.who.id !== b.who.id && gap <= GAP + GAP_PER_SECOND * (seconds - Math.min(a.since, b.since))) pairs.push({ a, b, gap })
    }
    for (const { a, b } of pairs.sort((p, q) => p.gap - q.gap)) {
      if (!waiting.has(a) || !waiting.has(b)) continue
      if (rooms.size >= MAX_ROOMS) return
      let code: string
      do code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
      while (rooms.has(code))
      const keys = new Map<string, Contender>()
      rooms.set(code, { players: [], ranked: { keys, seats: [], umpire: null, until: seconds + TURN_UP } })
      for (const player of [a, b]) {
        const key = randomBytes(16).toString('base64url')
        keys.set(key, player.who)
        waiting.delete(player)
        player.socket.send(`!match ${code} ${key}`)
        player.socket.close()
      }
    }
  }

  /** Whoever comes first waits for the other. */
  function enter(socket: WebSocket, code: string, local: boolean): void {
    const room = rooms.get(code) ?? { players: [], ranked: null }
    if (room.ranked || room.players.length > 1 || (!room.players.length && rooms.size >= MAX_ROOMS)) return refuse(socket, '!full')
    rooms.set(code, room)
    sit(socket, room, () => true)
    socket.on('close', (why) => dissolve(code, room, HUNG_UP.includes(why) ? '!left' : '!lost'))
    if (room.players.length === 2) begin(room)
    else if (local) homeAddress().then((home) => socket.send(`!open ${home}`))
    else socket.send('!open')
  }

  /** The same in a ranked room, for whoever has a key to it. */
  function takeSeat(socket: WebSocket, code: string, key: string): void {
    const room = rooms.get(code), ranked = room?.ranked, who = ranked?.keys.get(key)
    if (!room || !ranked || !who) return refuse(socket, '!no')
    ranked.keys.delete(key)
    const seat = room.players.length as 0 | 1
    ranked.seats.push(who)
    sit(socket, room, (text) => ranked.umpire?.hear(seat, text) ?? false)
    socket.on('close', (why) => {
      if (ranked.umpire) {
        ranked.umpire.gone(seat, HUNG_UP.includes(why))
        // After a duel nobody is told that the other one has gone: they may still be watching the last blow.
        if (rooms.get(code) === room && !room.players.some(there)) rooms.delete(code)
      } else if (rooms.get(code) === room) { // they were alone, and can call again
        room.players.pop()
        ranked.seats.pop()
        ranked.keys.set(key, who)
      }
    })
    if (room.players.length < 2) return socket.send('!open')
    ranked.until = seconds + LONGEST
    ranked.umpire = ladder!.umpire(ranked.seats as [Contender, Contender], (ended, notices) => {
      room.players.forEach((p, seat) => p.socket.send(notices[seat]))
      if (ended === 'done') ranked.until = seconds + LINGER
      else dissolve(code, room, ended === 'left' ? '!left' : '!lost')
    })
    begin(room)
  }

  const there = ({ socket }: Player) => socket.readyState === socket.OPEN
  const begin = (room: Room) => room.players.forEach((p, seat) => p.socket.send(`!here ${seat}`))

  /** passes: whether a message may go to the other player. */
  function sit(socket: WebSocket, room: Room, passes: (text: string) => boolean): void {
    const player: Player = { socket, sent: 0, alive: true }
    room.players.push(player)
    socket.on('pong', () => { player.alive = true })
    socket.on('message', (data, binary) => {
      const text = data.toString()
      if (binary || text[0] === '!' || ++player.sent > MAX_RATE) return socket.terminate()
      if (!passes(text)) return
      const other = room.players.find((p) => p !== player)?.socket
      if (other && other.bufferedAmount > MAX_BEHIND) return other.terminate()
      other?.send(text)
    })
  }

  /** The room is over for whoever is still in it. */
  function dissolve(code: string, room: Room, notice: '!left' | '!lost'): void {
    if (rooms.get(code) === room) rooms.delete(code)
    for (const { socket } of room.players.filter(there)) {
      socket.send(notice)
      socket.close()
    }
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
    for (const [code, room] of rooms) if (room.ranked && seconds > room.ranked.until) {
      room.ranked.until = seconds + LINGER
      if (!room.ranked.umpire?.gone(0, false)) dissolve(code, room, '!lost')
    }
    for (const player of [...[...rooms.values()].flatMap((room) => room.players), ...waiting]) {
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
