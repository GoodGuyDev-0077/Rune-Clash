// The line to a friend's or a ranked opponent's game, by way of server/relay.ts. Nothing that arrives here is trusted.
import { PAGES, type Fight, type FightEvent, type Input, type Power, type Side } from './rules/fight.ts'
import { validPower } from './rules/growth.ts'
import { createLockstep, MAX_DELAY, type Lockstep } from './rules/lockstep.ts'
import { MAX_RATING, START_RATING } from './rules/rank.ts'
import { RATE } from './rules/spells.ts'
import { spellIds, validName } from './save.ts'
import type { Opponent } from './types.ts'
import type { Rated } from './wire.ts'

declare const __BUILD__: string

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // none that look alike
export const newCode = (): string => Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => LETTERS[n % LETTERS.length]).join('')
/** The code in whatever was typed or pasted: a whole link, or just its last letters. */
export const codeIn = (text: string): string | null => /(?:^|duel=)([A-HJ-NP-Z2-9]{5})$/i.exec(text.trim())?.[1].toUpperCase() ?? null

/** What a player brings to the next duel. */
export type Hand = Opponent & { book: string[]; power: Power; ready: boolean }
export type Friend = ReturnType<typeof callFriend>

const RETRY = 1000
/** How long a call may ring. A host that is still waking the relay can hold it for a while, and then forget it. */
const PATIENCE = 20000
/** The same while looking for an opponent, which doesn't last much longer than that. */
const SHORT_PATIENCE = 5000
/** How long to wait, after the last blow of a ranked duel, for the server to say what it was worth. */
const VERDICT = 8000
/** Closes a line that failed. The relay tells the other side that it broke, not that somebody left. */
const FAILED = 4000
const PING_GAP = 400
/** Milliseconds there and back, before anything has been measured. */
const USUAL_TRIP = 100

/**
 * A free host puts the relay to sleep when nobody duels, and needs about a minute to wake it. Called as the game loads,
 * so that less of the wait is left to see. When the relay runs with the game itself there is nothing to wake.
 */
export function wakeRelay(): void {
  const relay = import.meta.env.VITE_RELAY
  if (relay) fetch(relay, { mode: 'no-cors' }).catch(() => {}) // callFriend() keeps trying, and tells the player
}

/** Calls the relay, and gives up when it has rung for too long. */
function ring(path: string, patience: number): WebSocket {
  const socket = new WebSocket(`${(import.meta.env.VITE_RELAY || location.origin).replace(/^http/, 'ws')}${path}`)
  const tired = setTimeout(() => socket.close(), patience)
  for (const event of ['open', 'close']) socket.addEventListener(event, () => clearTimeout(tired))
  return socket
}

/**
 * Waits in line for a ranked opponent. Resolves with the room to meet in and the key to a seat there, or null once over is aborted.
 * ticket: asked for a new one for every try. null: there is none right now. Whatever it throws ends the search.
 */
export function findOpponent(ticket: () => Promise<string | null>, over: AbortSignal): Promise<{ code: string; key: string } | null> {
  return new Promise((found, failed) => {
    let socket: WebSocket | undefined
    const dial = async () => {
      if (over.aborted) return
      const good = await ticket()
      if (over.aborted) return
      if (!good) return void setTimeout(again, RETRY)
      let met = false
      socket = ring(`/match/${good}`, SHORT_PATIENCE)
      socket.onmessage = ({ data }) => {
        const [, code, key] = /^!match ([A-HJ-NP-Z2-9]{5}) ([\w-]{1,64})$/.exec(String(data)) ?? []
        if (!code) return
        met = true
        found({ code, key })
      }
      socket.onclose = () => { if (!met) setTimeout(again, RETRY) }
    }
    const again = () => void dial().catch(failed)
    over.addEventListener('abort', () => {
      found(null)
      socket?.close()
    }, { once: true })
    if (over.aborted) found(null)
    else again()
  })
}

/** Keeps calling until the friend is there. After that, a lost line is over for good. who: how sentences for the player begin. key: to a seat in a ranked room. */
export function callFriend(code: string, hand: Hand, who: 'Your friend' | 'Your opponent' = 'Your friend', key?: string) {
  const them = who.replace('Y', 'y')
  const line = new AbortController()
  let socket: WebSocket
  let seat: Side = 0
  let mine = hand
  let theirs: Hand | null = null
  let duel: Lockstep | null = null
  let trips: number[] = []
  let patience: ReturnType<typeof setTimeout> | undefined
  let tell: (result: Rated | null) => void
  const rated = new Promise<Rated | null>((r) => { tell = r })

  const friend = {
    /** Aborted when the line is over, with a sentence for the player as the reason. */
    over: line.signal,
    /** What the relay says until the friend is there. null while it doesn't answer: it sleeps, or can't be reached. */
    status: null as string | null,
    /** The address of this game for others on the same Wi-Fi. null when only this computer can reach it. */
    home: location.origin as string | null,
    get theirs() { return theirs },
    /** Once the line is over: true when they hung up or closed the game, false when the line broke or the duel failed. */
    left: false,
    /** There from the moment both are ready, until the next show(). */
    get duel() { return duel },
    /**
     * What a ranked duel was worth, as the server has written it down. null: it doesn't count, or the line was over before the server
     * had said anything. Comes with the last blow or a little later. Hanging up before that is safe, but then nobody hears it.
     */
    rated,
    /** Called when any of the above has changed. */
    changed() {},
    /** Tells the friend what this player brings. */
    show(hand: Hand): void {
      duel = null
      mine = hand
      send(hand)
      begin()
    },
    /** One frame of the duel. */
    advance(ticks: number, read: () => Input, show: (fight: Fight, events: FightEvent[]) => void): Fight {
      attempt(() => {
        const inputs = duel!.advance(ticks, read, show)
        if (inputs.length) send(inputs)
        // Both have sent all that the server needs by now: neither fight could have ended without the other's inputs.
        if (duel!.fight.outcome !== null) patience ??= setTimeout(() => tell(null), VERDICT)
      })
      return duel!.fight
    },
    /** broken: the duel can't go on, so nobody has won it. */
    hangUp(broken = false): void {
      end('', broken ? FAILED : undefined)
    },
  }

  function end(reason: string, why?: number): void {
    if (line.signal.aborted) return
    line.abort(reason)
    tell(null) // unless they know already
    clearTimeout(patience)
    clearInterval(pings)
    socket.close(why)
    friend.changed()
  }
  function attempt(act: () => void): void {
    try {
      act()
    } catch (error) {
      console.error(error)
      end('The two games no longer match, so this duel is over.', FAILED)
    }
  }
  const send = (message: unknown) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)) }
  const wait = (status: string | null) => {
    friend.status = status
    friend.changed()
  }

  /** Seat 0 says go, and how late inputs count: long enough for them to arrive in time, most of the time. */
  function begin(): void {
    if (seat !== 0 || duel || !mine.ready || !theirs?.ready) return
    const trip = trips.sort((a, b) => a - b)[Math.floor(trips.length * 0.75)] ?? USUAL_TRIP
    const delay = Math.min(MAX_DELAY, 3 + Math.ceil((trip / 2 / 1000) * RATE))
    send({ start: delay })
    const hands: [Hand, Hand] = [mine, theirs]
    mine = { ...mine, ready: false }
    theirs = { ...theirs, ready: false }
    // So that both count down together.
    setTimeout(() => open(hands, delay), trip / 2)
  }
  /** Seat 0's hand comes first, on both computers. */
  function open([a, b]: [Hand, Hand], delay: number): void {
    if (line.signal.aborted) return
    duel = createLockstep([a.book, b.book], seat, delay, [a.power, b.power])
    friend.changed()
  }

  function heard(text: string): void {
    const message = JSON.parse(text)
    if (Array.isArray(message)) return duel?.receive(message)
    if ('ping' in message) return send({ pong: message.ping })
    if ('pong' in message) return void (trips = [...trips.slice(-8), performance.now() - Number(message.pong)])
    if ('build' in message) {
      if (message.build !== __BUILD__) return end('One of you has an older version of the game. Reload the page on both sides, then try again.')
      return send(mine)
    }
    if ('book' in message) {
      const book = spellIds(message.book)
      if (!book.length || book.length > PAGES || book.length !== message.book.length) throw new Error('Not a grimoire')
      const { level, rating } = message
      const name = validName(message.name), power = validPower(message.power, level)
      if (!name || !power || !Number.isInteger(rating) || rating < START_RATING || rating > MAX_RATING) throw new Error('Not a mage')
      theirs = { name, level, rating, book, power, ready: message.ready === true }
      friend.changed()
      return begin()
    }
    if ('start' in message) {
      const delay = message.start
      if (seat !== 1 || !mine.ready || !theirs?.ready || !Number.isInteger(delay) || delay < 1 || delay > MAX_DELAY) throw new Error('Not a start')
      const hands: [Hand, Hand] = [theirs, mine]
      mine = { ...mine, ready: false }
      theirs = { ...theirs, ready: false }
      open(hands, delay)
    }
  }

  function dial(): void {
    let refused = false
    let gone = friend.left = false
    socket = ring(`/duel/${code}${key ? `/${key}` : ''}`, PATIENCE)
    socket.onmessage = ({ data }) => {
      if (line.signal.aborted) return
      const [notice, detail] = String(data).split(' ')
      if (notice === '!open') {
        if (detail !== undefined) friend.home = detail || null
        wait(`Waiting for ${them}…`)
      } else if (notice === '!rated') tell(JSON.parse(String(data).slice(7)))
      else if (notice === '!unrated') tell(null)
      else if (notice === '!full' || notice === '!no') {
        refused = true
        wait('Two players are already in this duel.')
      } else if (notice === '!here') {
        seat = detail === '1' ? 1 : 0
        send({ build: __BUILD__ })
      } else if (notice === '!left' || notice === '!lost') {
        gone = true
        friend.left = notice === '!left'
      } else attempt(() => heard(data))
    }
    socket.onclose = () => {
      if (line.signal.aborted) return
      if (theirs) return end(friend.left ? `${who} has left.` : navigator.onLine ? `The connection to ${them} broke.` : 'You lost your connection.')
      if (!refused && !gone) wait(null)
      setTimeout(() => { if (!line.signal.aborted) dial() }, RETRY)
    }
  }
  dial()
  const pings = setInterval(() => { if (seat === 0 && theirs && !duel) send({ ping: performance.now() }) }, PING_GAP)
  return friend
}
