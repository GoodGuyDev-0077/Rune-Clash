// Runs a duel again from nothing but its moves, and counts what the server keeps of it. Pure: server/ranked.ts decides what follows.
import type { BotDuel } from '../wire.ts'
import { IDLE, newFight, step, type Fight, type Input, type Outcome, type Power, type Side } from './fight.ts'
import { CHECK, digest, MAX_DELAY, pack, receive, unpack } from './lockstep.ts'
import { skillAt } from './rank.ts'
import { createRival, styleAt } from './rival.ts'
import { RATE } from './spells.ts'

/** No duel gets this far: the ruin has crumbled over both mages long before. */
export const MAX_TICKS = 240 * RATE

/** health: what is left, in percent. parries: strikes thrown back. casts: spell id to how often. */
export type Tally = { health: number; runes: number; perfects: number; parries: number; casts: Record<string, number> }
/** outcome null: it isn't over. */
export type Replay = { outcome: Outcome; ticks: number; sides: [Tally, Tally] }

/** Advances a fight and keeps count. */
function witness(fight: Fight) {
  const blank = (): Tally => ({ health: 0, runes: 0, perfects: 0, parries: 0, casts: {} })
  const sides: [Tally, Tally] = [blank(), blank()]
  return {
    step(inputs: [Input, Input]): void {
      if (fight.tick >= MAX_TICKS) throw new Error('This duel never ends')
      for (const e of step(fight, inputs)) {
        if (e.type === 'parry') sides[e.side].parries++
        else if (e.type === 'windup') {
          const side = sides[e.side]
          side.runes++
          if (e.tier === 'perfect') side.perfects++
          side.casts[e.spell.id] = (side.casts[e.spell.id] ?? 0) + 1
        }
      }
    },
    replay(): Replay {
      fight.fighters.forEach((f, side) => { sides[side].health = Math.round((100 * f.health) / f.fullHealth) })
      return { outcome: fight.outcome, ticks: fight.tick, sides }
    },
  }
}

/**
 * The same duel as the two createLockstep() with these books, powers and delay, from what each of them sends. It runs along
 * while the inputs arrive, so that hardly any of them have to be kept.
 */
export type Referee = ReturnType<typeof createReferee>
export function createReferee(books: [string[], string[]], delay: number, powers: readonly [Power, Power]) {
  const fight = newFight(books, { powers }), { step, replay } = witness(fight)
  const lines = [0, 1].map(() => Array<unknown>(delay).fill(pack(IDLE)))
  let agreed = 0
  return {
    get outcome() { return fight.outcome },
    replay,
    /** Throws on anything that the other player's game would not take. */
    receive(side: Side, packed: unknown[]): void {
      if (lines[side].length + packed.length > 2 * MAX_DELAY) throw new Error('Not a list of inputs')
      lines[side].push(...packed)
      while (lines[0].length && lines[1].length && fight.outcome === null) {
        const now = fight.tick
        if (now % CHECK === 0) agreed = digest(fight)
        step([receive(lines[0].shift(), now, delay, agreed), receive(lines[1].shift(), now, delay, agreed)])
      }
    },
  }
}

/** The fight of a duel with a bot, and the bot's mind: each tick is step(fight, [the player's input, think(fight, 1)]). */
export const openBotDuel = ({ seed, me, bot }: Pick<BotDuel, 'seed' | 'me' | 'bot'>) =>
  ({ fight: newFight([me.book, bot.book], { powers: [me.power, bot.power] }), think: createRival(styleAt(skillAt(bot.rating)), seed) })

/** Writes down the player's inputs of a duel with a bot, as [input, times, input, times, ...]. */
export function createRecorder() {
  const moves: number[] = []
  return {
    moves,
    /** Call it once for every tick, with what is then given to step(). */
    add(input: Input): Input {
      const packed = pack(input)
      if (moves.at(-2) === packed) moves[moves.length - 1]++
      else moves.push(packed, 1)
      return input
    },
  }
}

/** A duel with a bot, from the player's moves. null: they are no moves, or don't lead to an end. */
export function replayBot(duel: Pick<BotDuel, 'seed' | 'me' | 'bot'>, moves: unknown): Replay | null {
  if (!Array.isArray(moves) || moves.length % 2 || moves.length > 2 * MAX_TICKS) return null
  const { fight, think } = openBotDuel(duel), { step, replay } = witness(fight)
  try {
    for (let i = 0; i < moves.length && fight.outcome === null; i += 2) {
      const input = unpack(moves[i]), times: unknown = moves[i + 1]
      if (!Number.isInteger(times) || (times as number) < 1) return null
      for (let n = times as number; n > 0 && fight.outcome === null; n--) step([input, think(fight, 1)])
    }
  } catch { // not an input, or no end
    return null
  }
  return fight.outcome === null ? null : replay()
}
