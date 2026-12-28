import '@fontsource/alegreya-sans/latin-500.css'
import '@fontsource/alegreya-sans/latin-700.css'
import '@fontsource/alegreya-sans/latin-800.css'
import './ui/theme.css' // before the screens, which build on it
import { Timer } from 'three/webgpu'
import { createSound } from './audio.ts'
import { callFriend, codeIn, findOpponent, newCode, wakeRelay, type Friend } from './friend.ts'
import { portal } from './portal.ts'
import { newFight, revive, step, type Fight, type FightEvent, type Input } from './rules/fight.ts'
import { earn, firstWin, GIFT, levelOf, powerAt, powerOf, revivePrice } from './rules/growth.ts'
import { BATTLES, HARD, type Battle, type Foe } from './rules/ladder.ts'
import { rated, skillAt } from './rules/rank.ts'
import { createRival, styleAt, type Style } from './rules/rival.ts'
import { RATE, spellOf } from './rules/spells.ts'
import { loadProgress, newName, saveProgress, validName } from './save.ts'
import { clock, tick, wait } from './scene/clock.ts'
import { createDirector } from './scene/director.ts'
import { createMage } from './scene/mage.ts'
import { createStage } from './scene/stage.ts'
import { createVfx } from './scene/vfx.ts'
import { STORY } from './story.ts'
import { PLAYER_X, RIVAL_X, type Facts, type Line, type Mage, type Mode, type Next, type Opponent, type Report, type Settings } from './types.ts'
import { createGrimoire } from './ui/grimoire.ts'
import { createHands } from './ui/hands.ts'
import { createHud, ready, showFatal } from './ui/hud.ts'
import { createScreens } from './ui/screens.ts'
import { createStory } from './ui/story.ts'

const LOW_HEALTH = 0.3
/** Seconds without word from the friend before the player is told. */
const STALLED = 0.5
/** Seconds to look for a ranked opponent before a bot steps in, and for the one found to turn up. */
const SEARCH = 20
const TURN_UP = 8
/** Seconds a ranked opponent may be silent before the duel is called off, and the player may be away before it is lost. */
const SILENT = 20
const AWAY = 12
/** Seconds between two offers of double ink. */
const OFFER_GAP = 180

type Outcome = Report['outcome']
type Played = { outcome: Outcome; facts: Facts; health: number }
type Advance = (read: () => Input, show: (fight: Fight, events: FightEvent[]) => void) => Fight

declare global {
  /** The visitor counter from index.html. Missing when it is blocked, still loading, or on a portal. */
  interface Window { goatcounter?: { count?(what: { path: string; event: true }): void } }
}
/** Tells the counter that something happened. It counts people, not how often they did it. */
const count = (...events: string[]) => { for (const path of events) window.goatcounter?.count?.({ path, event: true }) }
const today = () => new Date().toLocaleDateString('sv') // 2026-12-31, in local time

/** How far the loading screen's bar has come, 0-1. index.html draws it. */
const loaded = (part: number) => document.querySelector<HTMLElement>('#boot')?.style.setProperty('--done', String(part))

async function start(): Promise<void> {
  wakeRelay()
  const root = document.querySelector<HTMLElement>('#hud')!
  await portal.open()
  const progress = loadProgress()
  saveProgress(progress) // or a new player would get another name on every visit
  const [first] = (BATTLES.at(progress.won) ?? BATTLES[0]).foes
  let parts = 0
  const part = <T>(work: Promise<T>) => work.finally(() => loaded(++parts * 0.18))
  // The rival is not in the title's picture, so nobody waits for theirs: until it is here, they wear the player's.
  const [stage, player, rival] = await Promise.all([
    part(createStage(document.querySelector<HTMLCanvasElement>('#view')!)), part(createMage('player')), part(createMage('player')),
  ])
  const mages: [Mage, Mage] = [player, rival]
  player.root.position.x = PLAYER_X
  player.root.rotation.y = Math.PI / 2
  rival.root.position.x = RIVAL_X
  rival.root.rotation.y = -Math.PI / 2
  stage.scene.add(player.root, rival.root)

  /** At the other end of the line, while there is one. */
  let friend: Friend | null = null
  /** What to do when a ranked opponent has been silent for too long. A friend is waited for. */
  let silent: (() => void) | null = null
  const vfx = createVfx(stage)
  const hud = createHud(root)
  const sound = createSound()
  const hands = createHands(root)
  const book = createGrimoire(root, sound)
  const story = createStory(root)
  const director = createDirector({ stage, vfx, hud, sound, mages })
  const hand = () => ({
    book: progress.equipped, name: validName(portal.name) ?? progress.name, level: levelOf(progress.xp), rating: progress.rating, power: powerOf(progress),
  })
  const browse = async () => {
    stage.shot('book')
    await book.browse(progress)
    stage.shot(friend ? 'fight' : 'title')
    friend?.show({ ...hand(), ready: false })
  }
  const apply = (s: Settings) => {
    sound.volume(portal.muted ? 0 : s.volume, portal.muted ? 0 : s.music)
    stage.quality(s.quality)
    root.classList.toggle('lefty', s.lefty)
  }
  const screens = createScreens(root, apply, browse)
  apply(screens.settings)
  portal.changed = () => apply(screens.settings)

  for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, () => sound.unlock(), true)
  addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('button')) sound.press() }, true)

  /** Runs once per frame while a duel is on. */
  let running: (() => void) | null = null
  const timer = new Timer()
  timer.connect(document)
  function frame(): void {
    timer.update()
    tick(screens.paused ? 0 : timer.getDelta() * (running && !friend ? screens.settings.pace : 1))
    running?.()
    portal.playing(running !== null && !screens.paused)
    player.update()
    rival.update()
    vfx.update()
    stage.render()
  }

  // ---- story ----

  /** One battle after the other, until the player has had enough. */
  async function campaign(battle: Battle, hard: boolean): Promise<void> {
    for (let told = false; ;) {
      const next = await fightStory(battle, hard, told)
      if (next === 'left') return
      told = next === 'again'
      if (told) continue
      const after = BATTLES[BATTLES.indexOf(battle) + 1]
      if (!after || hard) return
      battle = after
    }
  }

  const summon = (foe: Pick<Foe, 'name' | 'mage' | 'echo'>) => screens.arriving(foe, rival.wear(foe.mage, foe.echo))

  /** told: the player has just heard what comes before. 'ladder' only after a win: on to the next one. */
  async function fightStory(battle: Battle, hard: boolean, told: boolean): Promise<Next | 'left'> {
    const fresh = BATTLES.indexOf(battle) === progress.won
    const { before, after } = STORY[battle.id]
    if (!told && !hard) await talk(before, battle.foes[0])
    await summon(battle.foes[0])
    pose('fight')
    if (battle.kind !== 'lesson') { // where a new player learns by playing, at once
      if ((await screens.versus(battle, hard)) === 'back') return 'left'
      pose('fight') // the pages can be changed there, and the book moves the camera
    }
    count('duel', `duel-${battle.id}`)
    const played = await meetAll(battle, hard)
    if (!played) return 'left'
    const { outcome } = played
    const level = Math.max(...battle.foes.map((f) => f.level)) + (hard ? HARD : 0)
    if (outcome === 'win') {
      count(`beat-${battle.id}`)
      if (fresh) progress.won++
      if (hard && !progress.hard.includes(battle.id)) progress.hard.push(battle.id)
    }
    const next = await report(played, battle.foes.at(-1)!.name, 'story', level, hard)
    if (outcome !== 'win') return next === 'again' ? next : 'left'
    if (fresh) await talk(after, battle.foes.at(-1)!)
    const offered = battle.pages.filter((id) => !progress.known.includes(id)).map(spellOf)
    if (offered.length) {
      stage.shot('book')
      await book.learn(progress, offered)
    }
    return next
  }

  async function talk(lines: Line[], foe: Foe): Promise<void> {
    if (!lines.length) return
    // On a slow line, nobody should turn up after their own words.
    for (const who of new Set(lines.map((l) => l.who))) if (!['', 'you', 'echo', 'page'].includes(who)) fetch(`${import.meta.env.BASE_URL}models/${who}.glb`).catch(() => {})
    await summon(foe)
    pose('talk')
    // Whoever speaks steps in front of the camera, alive: only an echo looks like one. Until its own duel the page borrows Vesper.
    await story.talk(lines, (who) => {
      if (who === 'echo') void rival.wear(foe.mage, foe.echo)
      else if (who === 'page') void rival.wear(foe.mage === 'page' ? 'page' : 'vesper')
      else if (who && who !== 'you') void rival.wear(who)
    })
  }

  /** Every opponent of a battle in turn. The player keeps their health, and can get back up once. */
  async function meetAll({ id, kind, foes, twist }: Battle, hard: boolean): Promise<Played | null> {
    const facts: Facts = { seconds: 0, parries: 0, perfects: 0 }
    let played: Played | null = null
    let canRise = kind !== 'lesson'
    for (const foe of foes) {
      if (played) {
        await summon(foe)
        pose('fight')
      }
      const level = foe.level + (hard ? HARD : 0)
      const pages: string[] = foe.book ?? progress.equipped
      const style: Style = hard ? { ...foe.style, react: Math.round(foe.style.react * 0.8), fizzle: foe.style.fizzle / 2 } : foe.style
      const fight = newFight([progress.equipped, pages], { powers: [powerOf(progress), powerAt(level, pages)], twist, start: played?.health })
      const lesson = kind === 'lesson' ? story.lesson() : null
      const advance = local(fight, style, lesson?.see)
      for (;;) {
        played = await play(foe.name, advance, facts, { veiled: twist === 'veiled', rival: foe })
        if (played?.outcome !== 'lose' || !canRise) break
        canRise = false
        const price = revivePrice(level)
        const affordable = progress.ink >= price ? price : null
        let how = await screens.fallen(foe.name, affordable, portal.ads)
        // No ad came: the other ways are still open.
        if (how === 'ad' && !(await portal.reward())) how = await screens.fallen(foe.name, affordable, false)
        if (how === 'no') break
        if (how === 'ink') {
          progress.ink -= price
          saveProgress(progress)
        }
        count(`rise-${id}`)
        revive(fight, 0)
        pose('fight')
      }
      lesson?.end()
      if (played?.outcome !== 'win') return played
    }
    return played
  }

  /** The computer plays the other side. A fixed step keeps every computer's fight identical, whatever its frame rate. */
  function local(fight: Fight, style: Style, see?: (fight: Fight, events: FightEvent[]) => void): Advance {
    const think = createRival(style, Math.floor(Math.random() * 2 ** 31))
    let owed = 0
    return (read, show) => {
      owed += clock.dt * RATE
      for (; owed >= 1 && fight.outcome === null; owed--) {
        const events = step(fight, [read(), think(fight, 1)])
        show(fight, events)
        see?.(fight, events)
      }
      return fight
    }
  }

  // ---- ranked ----

  async function ranked(): Promise<void> {
    while ((await duelRanked()) === 'again');
  }

  async function duelRanked(): Promise<Next | 'left'> {
    const over = new AbortController()
    const found = new AbortController()
    const limit = setTimeout(() => over.abort(), SEARCH * 1000)
    const looking = findOpponent({ rating: progress.rating, level: levelOf(progress.xp) }, over.signal).then(async (code) => {
      const line = code ? await turnUp(code) : null
      found.abort('')
      return line
    })
    const answer = await screens.search(progress, SEARCH, found.signal)
    clearTimeout(limit)
    over.abort()
    if (answer === 'back') {
      void looking.then((line) => line?.hangUp())
      return 'left'
    }

    const me: Opponent = { ...hand() }
    const line = friend = await looking
    const bot = !line
    const level = Math.max(1, me.level)
    const them: Opponent = line ? { ...line.theirs! } : { name: `${newName()}`, level, rating: me.rating }
    const pages = bot ? packed() : line!.theirs!.book
    const mage = bot ? BATTLES[Math.floor(Math.random() * (BATTLES.length - 1))].foes[0].mage : 'friend'
    await summon({ name: them.name, mage, echo: null })
    pose('fight')
    // Whoever leaves in the middle has lost: it is written down before the first blow and corrected after the last.
    const before = progress.rating
    const settle = (outcome: Outcome | null) => {
      progress.rating = outcome ? rated(before, them.rating, outcome, bot) : before
      saveProgress(progress)
    }
    await screens.matched(me, { ...them, bot, mage })
    settle('lose')
    count('duel', 'duel-ranked', bot ? 'duel-bot' : 'duel-stranger')
    let played: Played | null
    const facts: Facts = { seconds: 0, parries: 0, perfects: 0 }
    if (line) {
      clock.shared = true
      let news = ''
      const callOff = (why: string) => { news = why; line.hangUp(true) }
      // Behind another tab the game stands still, and the opponent would wait for nothing.
      let away: ReturnType<typeof setTimeout>
      const hidden = () => {
        clearTimeout(away)
        if (document.hidden) away = setTimeout(() => { gone = true; line.hangUp() }, AWAY * 1000)
      }
      let gone = false
      document.addEventListener('visibilitychange', hidden)
      hidden() // they may have been away since before the match was found
      const slow = setTimeout(callOff, SILENT * 1000, 'Your opponent didn’t get ready, so this duel doesn’t count.')
      line.show({ ...hand(), ready: true })
      await until(line, () => line.duel !== null)
      clearTimeout(slow)
      const begun = line.duel !== null
      silent = () => callOff('Your opponent stopped answering, so this duel doesn’t count.')
      played = begun ? await play(them.name, (read, show) => line.advance(clock.realDt * RATE, read, show), facts, { ranked: true, rival: { mage, echo: null } }) : null
      silent = null
      document.removeEventListener('visibilitychange', hidden)
      clearTimeout(away!)
      if (!played && begun && line.left) played = { outcome: 'win', facts, health: 0 }
      const broke = !played && !gone && (news || (line.over.aborted && line.over.reason))
      line.hangUp()
      friend = null
      clock.shared = false
      if (gone && !played) {
        await screens.notice('You were away for too long, so this duel counts as lost.')
        return 'left'
      }
      if (broke) {
        settle(null)
        stage.shot('title')
        await screens.notice(broke)
        return 'left'
      }
    } else {
      const fight = newFight([progress.equipped, pages], { powers: [powerOf(progress), powerAt(level, pages)] })
      played = await play(them.name, local(fight, styleAt(skillAt(before))), facts, { ranked: true, rival: { mage, echo: null } })
    }
    if (!played) return 'left'
    settle(played.outcome)
    return report(played, them.name, 'ranked', them.level, false, { before, after: progress.rating })
  }

  /** Calls a room the relay named. null when the other one doesn't come. */
  async function turnUp(code: string): Promise<Friend | null> {
    const line = callFriend(code, { ...hand(), ready: false }, 'Your opponent')
    const patience = setTimeout(() => line.hangUp(), TURN_UP * 1000)
    await until(line, () => line.theirs !== null)
    clearTimeout(patience)
    return line.over.aborted ? null : line
  }
  /** Resolves when it is true, or the line is over. */
  const until = (line: Friend, there: () => boolean) => new Promise<void>((done) => {
    line.changed = () => { if (there() || line.over.aborted) done() }
    line.changed()
  })
  /** Six pages for a bot, something of everything. */
  function packed(): string[] {
    const books = BATTLES.flatMap((b) => b.foes).flatMap((f) => (f.book && f.book.length === 6 ? [f.book] : []))
    return books[Math.floor(Math.random() * books.length)]
  }

  // ---- a friend ----

  /** Until one of the two has had enough. */
  async function duelFriend(invited: string | null): Promise<void> {
    for (let code = invited ?? newCode(); ;) {
      friend = callFriend(code, { ...hand(), ready: false })
      const answer = await screens.lobby(friend, code, invited !== null, progress.equipped)
      if (!answer) break // they are here, or the line is over
      friend.hangUp()
      if (answer === 'back') break
      code = invited = answer
    }
    const { over } = friend
    if (!over.aborted) await rival.wear('friend')
    clock.shared = true
    while (!over.aborted) {
      pose('fight')
      friend.show({ ...hand(), ready: false })
      if (await screens.meet(friend, progress)) break
      if (!friend.duel) continue
      const { advance } = friend
      count('duel', 'duel-friend')
      const { name, level } = friend.theirs!
      const played = await play(name, (read, show) => advance(clock.realDt * RATE, read, show), { seconds: 0, parries: 0, perfects: 0 })
      if (!played || (await report(played, name, 'friend', level, false)) === 'ladder') break
    }
    const news: string = over.reason ?? ''
    friend.hangUp()
    friend = null
    clock.shared = false
    history.replaceState(null, '', location.pathname + location.search) // or a reload would call them again
    stage.shot('title')
    if (news) await screens.notice(news)
  }

  // ---- any duel ----

  function pose(shot: 'fight' | 'talk' | 'title'): void {
    for (const mage of mages) mage.pose('idle')
    stage.shot(shot)
  }

  /** From the countdown to the last blow. advance runs the ticks that are due. facts are added to. null: someone left. */
  async function play(name: string, advance: Advance, facts: Facts, { veiled = false, ranked = false, rival = { mage: 'friend', echo: null } as { mage: string; echo: number | null } } = {}): Promise<Played | null> {
    let left = false
    let cast: Input['cast'] = null

    hud.open(['You', name], veiled, rival)
    screens.inDuel(true, () => { left = true }, friend !== null, ranked)
    sound.music('duel')
    for (const [i, word] of ['3', '2', '1'].entries()) {
      hud.shout(word)
      sound.count(3 - i)
      await wait(0.7)
    }
    hud.shout('Duel!')
    sound.count(0)

    hands.open(progress.equipped.map(spellOf), {
      rune(page, tier) {
        cast = { page, tier }
        if (tier === 'perfect') facts.perfects++
        sound.verdict(tier)
      },
      slip: () => sound.slip(),
    })
    const read = (): Input => {
      const mine = { guard: hands.guard, drawing: hands.drawing > 0, cast }
      cast = null
      return mine
    }
    const show = (fight: Fight, events: FightEvent[]) => {
      for (const e of events) if (e.type === 'parry' && e.side === 0) facts.parries++
      director.show(fight, events)
    }
    let from: number | null = null
    const fight = await new Promise<Fight>((over) => {
      let tense = false
      let silence = 0
      running = () => {
        const fight = advance(read, show)
        from ??= fight.tick
        director.update(fight, hands.drawing, friend?.duel?.delay)
        silence = friend?.duel?.waiting ? silence + clock.realDt : 0
        hud.stalled(silence > STALLED)
        if (silence > SILENT) silent?.()
        if (!tense && fight.fighters.some((f) => f.health < f.fullHealth * LOW_HEALTH)) {
          tense = true
          sound.music('tense')
        }
        if (friend?.over.aborted) left = true
        if (fight.outcome !== null || left) over(fight)
      }
    })
    running = null
    hands.close()
    screens.inDuel(false, () => {})
    if (left && fight.outcome === null) {
      hud.close()
      director.clear()
      return null
    }

    sound.music(null)
    await director.finish(fight)
    hud.close()
    const outcome = fight.outcome === 'draw' ? 'draw' : fight.outcome === 0 ? 'win' : 'lose'
    sound.outcome(outcome)
    if (outcome !== 'draw') stage.shot(outcome === 'win' ? 'victory' : 'defeat')
    await wait(0.9)
    facts.seconds += Math.round((fight.tick - from!) / RATE)
    return { outcome, facts, health: fight.fighters[0].health }
  }

  let offered = -Infinity
  /** Pays for the duel, saves, and shows it all. level: the opponent's. */
  async function report({ outcome, facts }: Played, name: string, mode: Mode, level: number, hard: boolean, rating: Report['rating'] = null): Promise<Next> {
    const earned = { ...earn({ mode, outcome, level, hard }), firstWin: outcome === 'win' && firstWin(progress, today()) }
    if (earned.firstWin) {
      earned.ink *= 2
      progress.winDay = today()
    }
    const xp = { before: progress.xp, after: progress.xp + earned.xp }
    progress.xp = xp.after
    progress.ink += earned.ink
    saveProgress(progress)
    const gap = OFFER_GAP - (performance.now() - offered) / 1000
    const double = !portal.ads || !earned.ink ? null : gap > 0 ? Math.ceil(gap) : async () => {
      if (!(await portal.reward())) return false
      offered = performance.now()
      progress.ink += earned.ink
      saveProgress(progress)
      return true
    }
    return screens.result({ outcome, name, facts, mode, earned, xp, rating, double })
  }

  /** Once a day, for an ad. */
  const gift = () => (portal.ads && progress.giftDay !== today() ? async () => {
    if (!(await portal.reward())) return 0
    progress.giftDay = today()
    progress.ink += GIFT
    saveProgress(progress)
    return GIFT
  } : null)

  loaded(0.95) // the bar glides there while the graphics chip gets ready
  await stage.warm()
  loaded(1)
  await stage.renderer.setAnimationLoop(frame)
  if (new URLSearchParams(location.search).has('stats')) showStats(stage.stats)
  ready()
  rival.wear(first.mage).catch(() => {}) // it is asked for again when they meet

  addEventListener('hashchange', () => { if (codeIn(location.hash.slice(1))) location.reload() })
  let invited = codeIn(location.hash.slice(1)) ?? portal.invited
  for (;;) {
    pose('title')
    sound.music('title')
    let choice = invited ? 'friend' as const : await screens.menu(progress, gift())
    if (choice === 'map') {
      const chosen = await story.map(progress)
      if (!chosen) continue
      choice = chosen
    }
    if (choice === 'friend') {
      await duelFriend(invited)
      invited = null
    } else if (choice === 'ranked') await ranked()
    else await campaign(choice.battle, choice.hard)
  }
}

function showStats(read: () => object): void {
  const box = document.body.appendChild(document.createElement('pre'))
  box.style.cssText = 'position:fixed;top:0;left:0;margin:0;padding:8px;background:#000c;color:#fff;font:14px monospace;pointer-events:none;z-index:99'
  let frames = 0
  let worst = 0
  let since = performance.now()
  let last = since
  const count = () => {
    frames++
    const now = performance.now()
    worst = Math.max(worst, now - last)
    last = now
    if (now - since >= 1000) {
      box.textContent = JSON.stringify({ fps: Math.round((frames * 1000) / (now - since)), worstMs: Math.round(worst), ...read() }, null, 1)
      frames = worst = 0
      since = now
    }
    requestAnimationFrame(count)
  }
  count()
}

start().catch((error: unknown) => {
  console.error(error)
  showFatal('The 3D scene could not start. Try updating your browser or graphics driver, then reload.')
})
