import type { Sound } from './types.ts'
import type { Tier } from './rules/rune.ts'

// Real recordings, mixed by art/sound/mix.py. A file is named after its sound; press.1 and press.2 are two versions of one.
const FILES = import.meta.glob<string>('./sounds/*.mp3', { query: '?url', import: 'default', eager: true })
type Mood = 'title' | 'duel' | 'tense'
// Where the sounds that repeat jump, in seconds: at the second time back to the first. From art/sound/recipes.py.
const LOOPS: Record<string, [start: number, end: number]> = {
  charge: [1, 5], 'music-title': [7.8, 81.57], 'music-duel': [30.44, 84.29], 'music-tense': [1.81, 45.02],
}

const POWER: Record<Tier, number> = { fizzle: 0.4, steady: 0.7, perfect: 1 }
// A weaker cast plays the same recording quieter and a little lower.
const TIER_RATE: Record<Tier, number> = { fizzle: 0.93, steady: 0.97, perfect: 1 }
// Every parry in a rally rings a step higher.
const PARRY_STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21]
const MAX_VOICES = 8

/** from: where the recording begins to sound. MP3s start with a little silence, and a parry must not wait for it. */
type Take = { buffer: AudioBuffer; from: number }
export type Bank = Map<string, Take[]>

/** Fetches every sound: the menu's first, the fight music last. One that fails stays silent. */
export async function loadBank(bank: Bank, ready: () => void = () => {}) {
  const place = (name: string) => ['press', 'music-title'].indexOf(name) + 1 || (name.startsWith('music') ? 4 : 3)
  const queue = Object.entries(FILES)
    .map(([path, url]) => ({ url, name: path.slice(path.lastIndexOf('/') + 1).replace(/(\.\d)?\.mp3$/, '') }))
    .sort((a, b) => place(a.name) - place(b.name))
  const load = async () => {
    for (let next = queue.shift(); next; next = queue.shift())
      try {
        const response = await fetch(next.url)
        if (!response.ok) throw new Error(String(response.status))
        const music = next.name.startsWith('music')
        // Decoding needs no click, unlike playing. The long pieces take a lower rate: they fill the memory.
        const buffer = await new OfflineAudioContext(1, 1, music ? 32000 : 44100).decodeAudioData(await response.arrayBuffer())
        const from = Math.max(0, buffer.getChannelData(0).findIndex((v) => Math.abs(v) > 0.002)) / buffer.sampleRate
        bank.set(next.name, [...(bank.get(next.name) ?? []), { buffer, from }])
        ready()
      } catch (error) {
        console.warn('Sound not loaded', next.name, error)
      }
  }
  await Promise.all([load(), load(), load(), load()])
}

/** One loop at a time, faded into the next. */
function createMusic(ctx: BaseAudioContext, out: AudioNode, bank: Bank) {
  let wanted: Mood | null = null
  let now: { mood: Mood; source: AudioBufferSourceNode; gain: GainNode } | null = null

  function refresh() {
    if (wanted === (now?.mood ?? null)) return
    const take = wanted && bank.get('music-' + wanted)?.[0]
    if (wanted && !take) return
    const t = ctx.currentTime
    if (now) {
      const { source, gain } = now
      gain.gain.setTargetAtTime(0, t, 0.4)
      source.stop(t + 2)
      source.onended = () => gain.disconnect()
      now = null
    }
    if (!wanted || !take) return
    const source = looping(ctx, take, 'music-' + wanted)
    const gain = new GainNode(ctx, { gain: 0 })
    gain.gain.setTargetAtTime(1, t, 0.3)
    source.connect(gain).connect(out)
    source.start(t, take.from)
    now = { mood: wanted, source, gain }
  }

  return {
    play(mood: Mood | null) {
      wanted = mood
      refresh()
    },
    refresh,
  }
}

const looping = (ctx: BaseAudioContext, { buffer }: Take, name: string) =>
  new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: LOOPS[name][0], loopEnd: LOOPS[name][1] })

/** Plays the bank on any context, so a fight can be rendered offline. A sound not yet loaded is silent. */
export function soundOn(ctx: BaseAudioContext, bank: Bank): Omit<Sound, 'unlock'> & { voices(): number; refresh(): void } {
  const gain = (value: number, to: AudioNode) => {
    const node = new GainNode(ctx, { gain: value })
    node.connect(to)
    return node
  }
  // effects -> dip -> effects volume -> soft ceiling <- music volume <- duck <- music
  // Warnings and parries skip the dip, so they always cut through.
  const ceiling = new WaveShaperNode(ctx, { curve: softClip() })
  ceiling.connect(ctx.destination)
  const effectsOut = gain(1, ceiling)
  const dip = gain(1, effectsOut)
  const musicOut = gain(1, ceiling)
  const duckGain = gain(1, musicOut)
  const score = createMusic(ctx, duckGain, bank)

  function lower(node: GainNode, depth: number, hold: number) {
    const t = ctx.currentTime
    node.gain.cancelScheduledValues(t)
    node.gain.setTargetAtTime(1 - depth, t, 0.02)
    node.gain.setTargetAtTime(1, t + hold, 0.2)
  }
  const duck = (depth: number, hold: number) => lower(duckGain, depth, hold)
  /** Make room for something the player must hear. */
  function cutThrough(hold: number) {
    lower(dip, 0.5, hold)
    duck(0.4, hold)
  }

  type Playing = { kind: string; vital: boolean; drop(fade?: number): void }
  // Oldest first. A voice over its kind's limit, or the total, is faded out.
  const playing: Playing[] = []
  function play(kind: string, max: number, key: string, level = 1, rate = 1, vital = false) {
    const takes = bank.get(key)
    if (!takes) return
    const { buffer, from } = takes[Math.floor(Math.random() * takes.length)]
    const same = playing.filter((v) => v.kind === kind)
    if (same.length >= max) same[0].drop()
    if (playing.length >= MAX_VOICES) (playing.find((v) => !v.vital) ?? playing[0]).drop()
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: rate })
    const out = gain(level, vital ? effectsOut : dip)
    source.connect(out)
    const born = ctx.currentTime
    const voice: Playing = {
      kind,
      vital,
      drop(fade = 0.03) {
        playing.splice(playing.indexOf(voice), 1)
        out.gain.setTargetAtTime(0, ctx.currentTime, fade)
        // One that has not sounded yet needs no fade.
        source.stop(ctx.currentTime === born ? born : ctx.currentTime + fade * 5)
      },
    }
    source.onended = () => {
      out.disconnect()
      const at = playing.indexOf(voice)
      if (at >= 0) playing.splice(at, 1)
    }
    playing.push(voice)
    source.start(0, from)
  }
  const jitter = () => 0.97 + 0.06 * Math.random()

  let charging: { source: AudioBufferSourceNode; out: GainNode } | null = null

  return {
    charge(amount) {
      const a = Math.min(1, amount || 0)
      const now = ctx.currentTime
      const take = bank.get('charge')?.[0]
      if (a > 0 && take) {
        if (!charging) {
          const source = looping(ctx, take, 'charge')
          const out = gain(0, dip)
          source.connect(out)
          source.start(0, take.from)
          charging = { source, out }
        }
        charging.out.gain.setTargetAtTime(0.25 + 0.45 * a, now, 0.18)
        charging.source.playbackRate.setTargetAtTime(0.9 + 0.3 * a, now, 0.18)
      } else if (charging) {
        const { source, out } = charging
        charging = null
        out.gain.setTargetAtTime(0, now, 0.09)
        source.stop(now + 0.5)
        source.onended = () => out.disconnect()
      }
    },

    verdict: (tier) => play('verdict', 1, 'verdict-' + tier),
    slip: () => play('slip', 1, 'slip'),

    warn(spell) {
      const grand = spell.weight === 'grand'
      play('warn', 2, `warn-${spell.type}-${grand}`, 1, 1, true)
      cutThrough(grand ? 0.8 : 0.3)
    },

    launch(spell, tier) {
      play('launch', 2, 'launch-' + spell.id, POWER[tier], TIER_RATE[tier] * jitter())
      if (spell.weight === 'grand') duck(0.3, 0.8)
    },

    impact(spell, tier) {
      const grand = spell.weight === 'grand'
      play('impact', 2, 'impact-' + spell.id, POWER[tier], TIER_RATE[tier] * jitter())
      duck(grand ? 0.6 : 0.3, grand ? 0.8 : 0.2)
    },

    clash() {
      play('clash', 1, 'clash', 1, jitter())
      duck(0.35, 0.25)
    },

    guard: (up) => play('guard', 1, up ? 'guard-up' : 'guard-down', 1, jitter()),

    blocked(broken) {
      play('blocked', 2, 'blocked-' + broken, 1, jitter())
      duck(0.3, 0.25)
    },

    parry(rally) {
      play('parry', 2, 'parry', 1, 2 ** (PARRY_STEPS[Math.min(9, Math.max(0, Math.round(rally)))] / 12), true)
      cutThrough(0.4)
    },

    hurt(amount) {
      const size = Math.min(1, Math.max(0, amount) / 30)
      if (amount < 8) return play('hurt', 1, 'hurt', 0.3 + size, jitter())
      play('hurt', 1, amount < 40 ? 'hurt-heavy' : 'hurt-last', 0.72 + 0.45 * size, (1.08 - 0.23 * size) * jitter())
      duck(0.3 + 0.4 * size, 0.2 + 0.6 * size)
    },
    cue: (kind) => play(kind, 1, 'cue-' + kind),
    press: () => play('press', 1, 'press', 1, jitter()),
    count: (left) => play('count', 1, left > 0 ? 'count-3' : 'count-0', 1, 1, true),

    outcome(result) {
      play('outcome', 1, 'outcome-' + result, 1, 1, true)
      duck(0.8, 2)
    },

    learned() {
      play('learned', 1, 'learned')
      duck(0.5, 1)
    },

    music(mood) {
      // The last chords of a duel make way for the next music.
      if (mood) playing.find((v) => v.kind === 'outcome')?.drop(0.3)
      score.play(mood)
    },
    refresh: score.refresh,

    volume(effects, music) {
      const set = (node: GainNode, level: number) => node.gain.setTargetAtTime(Math.min(1, Math.max(0, level || 0)) ** 2, ctx.currentTime, 0.03)
      set(effectsOut, effects)
      set(musicOut, music)
    },

    voices: () => playing.length,
  }
}

export function createSound(): Sound {
  let ctx: AudioContext | undefined
  let engine: ReturnType<typeof soundOn> | undefined
  // Set before the first click, applied on unlock.
  let volume: [number, number] = [1, 1]
  let mood: Parameters<Sound['music']>[0] = null
  const bank: Bank = new Map()
  if (typeof OfflineAudioContext !== 'undefined') void loadBank(bank, () => engine?.refresh())

  const live = () => {
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {})
    return engine
  }

  return {
    unlock() {
      if (!engine) {
        try {
          ctx = new AudioContext()
          engine = soundOn(ctx, bank)
          engine.volume(...volume)
          engine.music(mood)
        } catch (error) {
          console.warn('Sound unavailable', error)
        }
      }
      live()
    },
    charge: (amount) => live()?.charge(amount),
    verdict: (tier) => live()?.verdict(tier),
    slip: () => live()?.slip(),
    warn: (spell) => live()?.warn(spell),
    launch: (spell, tier) => live()?.launch(spell, tier),
    impact: (spell, tier) => live()?.impact(spell, tier),
    clash: () => live()?.clash(),
    guard: (up) => live()?.guard(up),
    blocked: (broken) => live()?.blocked(broken),
    parry: (rally) => live()?.parry(rally),
    hurt: (amount) => live()?.hurt(amount),
    cue: (kind) => live()?.cue(kind),
    press: () => live()?.press(),
    count: (left) => live()?.count(left),
    outcome: (result) => live()?.outcome(result),
    learned: () => live()?.learned(),
    music(value) {
      mood = value
      live()?.music(value)
    },
    volume(effects, music) {
      volume = [effects, music]
      engine?.volume(effects, music)
    },
  }
}

/** Straight up to 0.7, then bends so the output can never reach 1. */
function softClip() {
  return Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1
    const a = Math.abs(x)
    return Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28))
  })
}
