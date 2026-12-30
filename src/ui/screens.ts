// Every screen and dialog around a duel, from the title to the result.
import './screens.css'
import './moments.css'
import { codeIn } from '../friend.ts'
import { portal } from '../portal.ts'
import type { Twist } from '../rules/fight.ts'
import { GIFT, levelOf, MAX_LEVEL, pointsLeft, powerOf, xpFor } from '../rules/growth.ts'
import { BATTLES, HARD, type Battle, type Foe } from '../rules/ladder.ts'
import { rankOf } from '../rules/rank.ts'
import { spellOf } from '../rules/spells.ts'
import { validName } from '../save.ts'
import { ARTS, picture } from './art.ts'
import type { Choice, Facts, Next, Opponent, Progress, Screens, Settings } from '../types.ts'
import { growthWaiting } from './grimoire.ts'
import logo from './parts/logo.svg?raw'

// ---- drawings ----

const icon = (path: string, cls = '', color = 'currentColor') =>
  `<svg class="rc-icon ${cls}" viewBox="0 0 64 64" aria-hidden="true"><path fill="${color}" fill-rule="evenodd" d="${path}"/></svg>`
/** The small screen on every button that plays an ad. */
const AD = icon('M4 10H60V54H4ZM25 21V43L44 32Z', 'rc-ad')
/** Names come from other players and other data: never as markup. */
export const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// ---- words ----

const HELP = `
  <dl class="mo-rows">
    <div><dt>Draw a rune</dt><dd>Casts its spell. A clean one hits harder.</dd></div>
    <div><dt>Hold Space, or the shield</dt><dd>Blocks strikes.</dd></div>
    <div><dt>Tap it as a strike lands</dt><dd>Throws the strike back.</dd></div>
    <div><dt>Mark over your rival</dt><dd>Shows what is coming. Strikes break hexes, and hexes slip past a block.</dd></div>
    <div><dt>Full focus</dt><dd>Your next big spell surges. Clean runes and throwing back fill it.</dd></div>
  </dl>`

const choice = (name: string, heading: string, options: [string, string][]) => `
  <fieldset class="mo-row mo-choice"><legend>${heading}</legend>${options
    .map(([value, word]) => `<label><input type="radio" name="${name}" value="${value}"><span>${word}</span></label>`)
    .join('')}</fieldset>`
const SETTINGS = `
  <label class="mo-row"><span>Effects</span><input type="range" name="volume" min="0" max="100" step="5"><output></output></label>
  <label class="mo-row"><span>Music</span><input type="range" name="music" min="0" max="100" step="5"><output></output></label>
  ${choice('pace', 'Duel speed', [['1', 'Full'], ['0.8', 'Relaxed'], ['0.6', 'Slow']])}
  ${choice('quality', 'Picture', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}
  <label class="mo-row mo-switch"><span>Left-handed</span><input type="checkbox" role="switch" name="lefty"><b aria-hidden="true"></b></label>
  <p class="mo-credits">Lettering: Grenze Gotisch by The Grenze Gotisch Project Authors, SIL Open Font License 1.1. 3D: three.js by the three.js authors, MIT License.</p>`

export const TWISTS: Record<Twist, string> = {
  thin: 'Mana is scarce. It comes back slowly for both of you.',
  storm: 'A mana storm. It pours back fast for both of you.',
  crumbling: 'The ceiling gives way early, so don’t take your time.',
  glass: 'You both start with half your health.',
  veiled: 'You see that a spell is coming, but not which kind.',
  gauntlet: 'Two opponents, one after the other. Your health carries over.',
}

export const rankName = (rating: number) => {
  const { name, step } = rankOf(rating)
  return step ? `${name} ${'I'.repeat(step)}` : name
}
const clockText = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** A line of news with a clock, over a bar that fills. */
export const status = (text: string) => `<p class="wa-line"><span class="rc-status" role="status">${text}</span><time></time></p><div class="ui-bar" role="progressbar" aria-label="Waiting"></div>`
/** Shows in there that the arena has been waking for so many seconds. */
export function waking(el: Element, seconds: number): void {
  el.querySelector('time')!.textContent = clockText(seconds)
  // Nobody can tell how far the relay is, so the bar follows the usual minute and slows down towards the end.
  el.querySelector<HTMLElement>('.ui-bar')!.style.setProperty('--done', String(1 - Math.exp(-seconds / 25)))
  const news = !navigator.onLine ? 'You are offline. Check your connection.'
    : seconds < 90 ? 'Waking the arena. This takes about a minute.' : 'It is slow to wake today. Still trying…'
  const line = el.querySelector('.rc-status')!
  if (line.textContent !== news) line.textContent = news // or screen readers would say it every second
}
/** How full the experience bar is within a level, 0 to 1. */
const share = (xp: number, level: number) => (level >= MAX_LEVEL ? 1 : (xp - xpFor(level)) / (xpFor(level + 1) - xpFor(level)))

const WORDS = { win: 'Victory', lose: 'Defeat', draw: 'Draw' }
/** What to try after a duel that wasn't won. */
const advice = ({ parries, perfects }: Facts) =>
  !parries ? 'Tap your guard just before a strike lands, and it flies back.'
    : !perfects ? 'Take a breath, then draw. A clean rune hits much harder.'
      : 'Break a hex with a quick strike, and save your guard for the big ones.'

/** Whoever has no painting of their own borrows the ninth apprentice’s. An echo is its mage in one light. */
const painting = (mage: string, echo: number | null = null) =>
  `<div class="mo-paint ${echo === null ? '' : 'echo'}"${echo === null ? '' : ` style="--echo:#${echo.toString(16).padStart(6, '0')}"`}>${picture(ARTS[mage] ?? ARTS.ninth)}</div><div class="ui-scrim"></div>`

// ---- storage ----

const KEY = 'runeclash.settings'

function load(): Settings {
  let raw: Partial<Record<keyof Settings, unknown>> | null = null
  try {
    raw = JSON.parse(portal.store.getItem(KEY) ?? 'null')
  } catch {} // blocked or broken storage: start fresh
  const level = (v: unknown, normal: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : normal)
  return {
    volume: level(raw?.volume, 0.8),
    music: level(raw?.music, 0.6),
    quality: (['low', 'medium', 'high'] as const).find((q) => q === raw?.quality) ?? 'auto',
    pace: ([0.8, 0.6] as const).find((p) => p === raw?.pace) ?? 1,
    lefty: raw?.lefty === true,
  }
}

// ---- screens ----

/** refresh: the account, or what it brought, has changed. */
export function createScreens(root: HTMLElement, onSettings: (settings: Settings) => void, openBook: () => Promise<void>): Screens & { refresh(): void } {
  const settings = load()

  // <dialog> traps focus, closes on Escape and returns focus by itself.
  function dialog(name: string, heading: string, body: string, sheet = true): HTMLDialogElement {
    const el = document.createElement('dialog')
    el.className = `rc-dialog rc-${name}`
    el.setAttribute('aria-labelledby', `rc-${name}-heading`)
    const close = '<button type="button" class="rc-close" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5L19 19M19 5L5 19"/></svg></button>'
    el.innerHTML = `<div class="rc-slab ${sheet ? 'ui-panel' : ''}">
      <header><h2 id="rc-${name}-heading">${heading}</h2>${sheet ? close : ''}</header>
      <div class="rc-body">${body}</div></div>`
    el.addEventListener('click', (event) => {
      if (event.target === el || (event.target as Element).closest('[data-close]')) el.close()
    })
    root.append(el)
    return el
  }
  const help = dialog('help', 'How to play', HELP)
  help.querySelector('.rc-body')!.setAttribute('tabindex', '0')
  const options = dialog('settings', 'Settings', SETTINGS)
  const pause = dialog('pause', 'Paused', `
    <div class="rc-list">
      <button type="button" class="ui-button main" data-close autofocus>Back to the duel</button>
      <button type="button" class="ui-button quiet" data-open="help">How to play</button>
      <button type="button" class="ui-button quiet" data-open="settings">Settings</button>
      <button type="button" class="ui-button quiet" data-open="leave">Leave the duel</button>
    </div>`, false)
  const leave = dialog('leave', 'Leave the duel?', `
    <p></p>
    <div class="rc-list">
      <button type="button" class="ui-button main" data-close autofocus>Keep fighting</button>
      <button type="button" class="ui-button quiet" data-leave>Leave</button>
    </div>`, false)
  const dialogs = { help, settings: options, pause, leave }
  const isOpen = () => Object.values(dialogs).some((d) => d.open)
  const closeAll = () => Object.values(dialogs).reverse().forEach((d) => d.close())

  function open(name: keyof typeof dialogs): void {
    dialogs[name].showModal()
    if (name === 'help') help.querySelector('.rc-body')!.scrollTop = 0
  }
  root.addEventListener('click', (event) => {
    const name = (event.target as Element).closest<HTMLElement>('[data-open]')?.dataset.open
    if (name) open(name as keyof typeof dialogs)
  })
  // Arrow keys walk through any list of buttons.
  root.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key]
    const list = (event.target as Element).closest('.rc-list')
    if (!step || !list) return
    const buttons = [...list.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    buttons[(buttons.indexOf(event.target as HTMLButtonElement) + step + buttons.length) % buttons.length]?.focus()
    event.preventDefault()
  })

  const inputs = [...options.querySelectorAll('input')]
  const paint = () => {
    for (const input of inputs) {
      const value = settings[input.name as keyof Settings]
      if (input.type === 'radio') input.checked = input.value === String(value)
      else if (input.type === 'checkbox') {
        input.checked = settings.lefty
        input.parentElement!.querySelector('b')!.textContent = settings.lefty ? 'On' : 'Off'
      } else {
        const percent = Math.round(Number(value) * 100)
        input.value = String(percent)
        input.style.setProperty('--at', `${percent}%`)
        input.setAttribute('aria-valuetext', `${percent}%`)
        input.parentElement!.querySelector('output')!.textContent = percent ? String(percent) : 'Off'
      }
    }
  }
  paint()
  options.addEventListener('input', (event) => {
    const { name, value, checked } = event.target as HTMLInputElement
    if (name === 'quality') settings.quality = value as Settings['quality']
    else if (name === 'pace') settings.pace = Number(value) as Settings['pace']
    else if (name === 'lefty') settings.lefty = checked
    else settings[name as 'volume' | 'music'] = Number(value) / 100
    paint()
    try {
      portal.store.setItem(KEY, JSON.stringify(settings))
    } catch {} // blocked or full: the choice still holds for this visit
    onSettings(settings)
  })

  const pauseButton = document.createElement('button')
  pauseButton.type = 'button'
  pauseButton.className = 'rc-pause-button'
  pauseButton.dataset.open = 'pause'
  pauseButton.setAttribute('aria-label', 'Pause')
  pauseButton.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M18 15V33M30 15V33"/></svg>'
  pauseButton.hidden = true
  root.append(pauseButton)
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.repeat || pauseButton.hidden || isOpen()) return
    event.preventDefault() // or the same key press would close it again
    open('pause')
  })
  let onLeave = () => {}
  leave.querySelector('[data-leave]')!.addEventListener('click', () => {
    closeAll()
    onLeave()
  })

  /**
   * Show a full screen until one of its choices is made.
   * until can take the screen down before that: then its reason is the answer. reopened: the grimoire has been closed again.
   */
  function ask(name: string, label: string, html: string, until?: AbortSignal, reopened?: () => void): Promise<string> {
    const el = document.createElement('section')
    el.className = `rc-screen rc-${name}`
    el.setAttribute('aria-label', label)
    el.innerHTML = html
    root.append(el)
    el.querySelector<HTMLElement>('[data-first]')!.focus({ preventScroll: true })
    return new Promise((resolve) => {
      const done = new AbortController()
      let reading = Promise.resolve()
      const answer = (choice: string) => {
        done.abort()
        closeAll()
        el.remove()
        resolve(choice)
      }
      until?.addEventListener('abort', () => reading.then(() => { if (!done.signal.aborted) answer(until.reason) }), { signal: done.signal })
      root.addEventListener('click', async (event) => {
        const button = (event.target as Element).closest<HTMLElement>('[data-choice]')
        if (!button) return
        if (button.dataset.choice === 'book') {
          el.hidden = true
          await (reading = openBook())
          el.hidden = false
          reopened?.()
          button.focus({ preventScroll: true })
          return
        }
        answer(button.dataset.choice!)
      }, { signal: done.signal })
    })
  }
  /** look: 'main' or true for the one thing to do, 'quiet' for the way back. */
  const button = (attributes: string, text: string, look: boolean | string = '') =>
    `<button type="button" class="ui-button ${look === true ? 'main' : look || ''}" ${attributes}>${text}</button>`

  /** A painting of somebody the player has met, and over it whatever there is to say while they wait. */
  const waiting = (words: string) => {
    const met = ['ninth', ...BATTLES.slice(0, me?.won ?? 0).flatMap((b) => b.foes).filter((f) => f.echo === null).map((f) => f.mage)]
    const arts = Object.values(ARTS).filter((a) => met.includes(a.id))
    return `${picture(arts[Math.floor(Math.random() * arts.length)])}<div class="ui-scrim"></div><div class="wa-box">${words}</div>`
  }

  let together = false
  /** Brings the title up to date while it is open. */
  let refreshTitle = () => {}
  /** Where the player went from the title, to find the keyboard there again. */
  let went = ''
  /** The progress the title was last shown with. It is changed in place, so it stays true. */
  let me: Progress | null = null
  /** The story battle that was announced last, for the pages it brings. */
  let battleNow: Battle | null = null
  const one = (selector: string) => root.querySelector<HTMLElement>(selector)!

  return {
    settings,
    refresh: () => refreshTitle(),
    get paused() {
      return !pauseButton.hidden && !together && isOpen()
    },
    async menu(progress, gift, account) {
      me = progress
      battleNow = null
      const next = BATTLES.at(progress.won)
      const offer = `${AD}${GIFT} ink for an ad`
      const line = (attributes: string, text: string) => `<button type="button" class="ti-line" ${attributes}>${text}</button>`
      let el: HTMLElement
      let answered = false
      const refresh = () => {
        const { me } = account
        el.querySelector('.ti-name')!.textContent = me?.name ?? validName(portal.name) ?? progress.name
        // Until the server answers, nobody knows whether they are signed in.
        el.querySelector<HTMLElement>('.ti-sign')!.hidden = !portal.passwords || !(me ? me.guest : answered)
        el.querySelector('.ti-level')!.innerHTML = `<span>Level ${levelOf(progress.xp)}</span><span>${progress.ink} ink</span>`
        el.querySelector('.ti-rank')!.textContent = rankName(progress.rating)
        el.querySelector<HTMLElement>('.ti-new')!.hidden = !growthWaiting(progress)
      }
      const asked = ask('title', 'Runeclash', `
        <div class="ui-scrim left"></div>
        <h1>${logo}</h1>
        <div class="rc-list">
          ${next ? line('data-first data-choice="next"', `${progress.won ? 'Continue' : 'Begin'}<small>${progress.won ? esc([...new Set(next.foes.map((f) => f.name))].join(' and ')) : ''}</small>`)
            : line('data-first data-choice="map"', 'Story<small>Every battle, now on Hard</small>')}
          ${next?.chapter ? line('data-choice="map"', 'Chapters') : ''}
          ${line('data-choice="ranked"', 'Ranked<small class="ti-rank"></small>')}
          ${line('data-choice="friend"', 'Duel a friend')}
          ${line('data-choice="board"', 'Leaderboard')}
          ${line('data-choice="book"', 'Grimoire<i class="ti-new" role="img" aria-label="Upgrades wait"></i>')}
          ${line('data-open="settings"', 'Settings')}
          ${line('data-open="help"', 'Help')}
          ${gift ? line('data-gift', offer) : ''}
          <p class="ti-gift" role="status"></p>
        </div>
        <div class="ti-me">
          <button type="button" class="ti-account" data-choice="account"><span class="ti-name"></span> <small class="ti-sign">Sign in</small><span class="sr-only">, your account</span></button>
          <p class="ti-level"></p>
        </div>`, undefined, () => refresh())
      el = one('.rc-title')
      refreshTitle = refresh
      refresh()
      if (went === 'board' || went === 'account') el.querySelector<HTMLElement>(`[data-choice="${went}"]`)!.focus({ preventScroll: true })
      if (!account.me) void account.reach(90).then((yes) => {
        answered = yes
        refresh()
      })
      const claim = el.querySelector<HTMLButtonElement>('[data-gift]')
      claim?.addEventListener('click', async () => {
        claim.disabled = true
        claim.textContent = 'Playing the ad…'
        const got = await gift!().catch(() => 0)
        el.querySelector('.ti-gift')!.textContent = got ? `${got} ink for you. Come back tomorrow.` : 'The ad didn’t finish, so no gift yet.'
        if (got) claim.remove()
        else {
          claim.disabled = false
          claim.innerHTML = offer
        }
        refresh()
        el.querySelector<HTMLElement>('[data-first]')!.focus({ preventScroll: true })
      })
      const answer = went = await asked
      refreshTitle = () => {}
      return answer === 'next' ? { battle: next!, hard: false } : (answer as Exclude<Choice, object>)
    },
    lobby(friend, code, invited) {
      const done = new AbortController()
      const asked = ask('lobby', 'Duel a friend', waiting(`
        <div class="wa-code"><p>${invited ? 'Joining duel' : 'Send your friend this code, or the link'}</p><b class="rc-code">${esc(code)}</b>
          ${invited ? '' : '<input class="rc-link" readonly aria-label="Link to this duel"><p class="rc-local" hidden>This link only works on this computer. To let others on your Wi-Fi in, start the game with <b>npm run play</b>.</p>'}</div>
        ${status('')}
        <div class="rc-list">${invited ? '' : button('data-copy data-first', 'Copy the link', 'main')}${button('data-choice="back" data-first', 'Back', 'quiet')}</div>
        ${invited ? '' : `
        <details><summary>I have a code</summary>
          <form><input name="code" aria-label="Your friend’s code" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go"><button class="ui-button">Join</button><p class="rc-wrong" role="alert"></p></form></details>`}`), done.signal)
      const el = one('.rc-lobby')
      const link = el.querySelector<HTMLInputElement>('.rc-link')
      let asleep: boolean | null = null
      let seconds = 0
      friend.changed = () => {
        if (friend.theirs || friend.over.aborted) return done.abort('')
        if (asleep !== (asleep = friend.status === null)) {
          seconds = 0
          el.classList.toggle('rc-asleep', asleep)
          ;[...el.querySelectorAll<HTMLElement>('[data-first]')].find((b) => b.offsetParent)?.focus({ preventScroll: true })
        }
        if (!asleep) el.querySelector('.rc-status')!.textContent = friend.status
        if (!link) return
        const own = portal.invite(code)
        link.value = own ?? `${friend.home ?? location.origin}${location.pathname}#duel=${code}`
        el.querySelector<HTMLElement>('.rc-local')!.hidden = own !== null || friend.home !== null
      }
      friend.changed()

      const tick = () => {
        if (asleep) waking(el, seconds)
        else el.querySelector('time')!.textContent = clockText(seconds)
        seconds++
      }
      tick()
      const timer = setInterval(tick, 1000)

      const copy = el.querySelector<HTMLButtonElement>('[data-copy]')
      copy?.addEventListener('click', async () => {
        // Phones share it straight into a chat. Browsers offer neither this nor the clipboard on a plain Wi-Fi address.
        if (navigator.share && matchMedia('(pointer: coarse)').matches) return navigator.share({ title: 'Runeclash', text: 'Duel me!', url: link!.value }).catch(() => {})
        link!.select()
        const copied = await (navigator.clipboard?.writeText(link!.value).then(() => true, () => false) ?? document.execCommand('copy'))
        copy.textContent = copied ? 'Copied' : 'Copy the marked link above'
      })
      el.querySelector('form')?.addEventListener('submit', (event) => {
        event.preventDefault()
        const other = codeIn(el.querySelector<HTMLInputElement>('[name="code"]')!.value)
        if (other && other !== code) done.abort(other)
        else el.querySelector('.rc-wrong')!.textContent = other ? 'That is your own code.' : 'A code has five letters or digits. It never has I, O, 0 or 1.'
      })
      return asked.finally(() => clearInterval(timer))
    },
    meet(friend, progress) {
      me = progress
      const done = new AbortController()
      const side = '<div class="me-side"><h2></h2><p role="status"></p><ul></ul></div>'
      const asked = ask('meet', 'Your friend is here', `${side}${side}
        <div class="rc-list">${button('data-ready data-first', 'Ready', 'main')}${button('data-choice="book"', 'Change pages', 'quiet')}${progress.won || progress.xp ? '' : button('data-open="help"', 'How to play', 'quiet')}${button('data-choice="back"', 'Leave', 'quiet')}</div>`, done.signal, () => refresh())
      const el = one('.rc-meet')
      const ready = el.querySelector<HTMLButtonElement>('[data-ready]')!
      const mine = { name: validName(portal.name) ?? progress.name, level: levelOf(progress.xp), rating: progress.rating, power: powerOf(progress) }
      const show = (i: number, { name, level }: { name: string; level: number }, isReady: boolean, book: string[]) => {
        const side = el.querySelectorAll('.me-side')[i]
        side.classList.toggle('me-ready', isReady)
        side.querySelector('h2')!.textContent = name
        side.querySelector('p')!.textContent = `Level ${level}${isReady ? ', ready' : ''}`
        side.querySelector('ul')!.innerHTML = book.map((id) => `<li>${spellOf(id).name}</li>`).join('')
      }
      const refresh = () => {
        show(0, mine, ready.disabled, progress.equipped)
        show(1, friend.theirs!, friend.theirs!.ready, friend.theirs!.book)
      }
      friend.changed = () => {
        if (friend.over.aborted || friend.duel) return done.abort('')
        refresh()
      }
      friend.changed()
      ready.addEventListener('click', () => {
        ready.textContent = 'Waiting for your friend…'
        ready.disabled = el.querySelector<HTMLButtonElement>('[data-choice="book"]')!.disabled = true
        friend.show({ ...mine, book: progress.equipped, power: powerOf(progress), ready: true })
        refresh()
      })
      return asked
    },
    async search(progress, seconds, found, awake) {
      me = progress
      const asked = ask('lobby rc-asleep', 'Looking for an opponent',
        waiting(`${status('')}<div class="rc-list">${button('data-choice="back" data-first', 'Cancel', 'quiet')}</div>`), found)
      const el = one('.rc-lobby')
      let passed = 0
      let asleep = true
      const tick = () => {
        if (asleep) return waking(el, passed++)
        el.querySelector('time')!.textContent = clockText(passed)
        el.querySelector<HTMLElement>('.ui-bar')!.style.setProperty('--done', String(Math.min(1, passed / seconds)))
        passed++
      }
      tick()
      let timer = setInterval(tick, 1000)
      let over = false
      awake.then(() => {
        if (over) return
        asleep = false
        passed = 0
        el.querySelector('.rc-status')!.textContent = 'Looking for an opponent'
        clearInterval(timer) // or the first second would be a short one
        tick()
        timer = setInterval(tick, 1000)
      }, () => {}) // whoever called aborts found then
      return asked.finally(() => {
        over = true
        clearInterval(timer)
      })
    },
    async matched(you, them) {
      const side = ({ name, level, rating }: Opponent, bot = false) => `<div><h2 class="mo-name">${esc(name)}</h2><p>${rankName(rating)}, level ${level}${bot ? '. A bot, standing in.' : ''}</p></div>`
      await ask('pair', `${you.name} against ${them.name}${them.bot ? ', a bot' : ''}`,
        `${painting(them.mage)}<div class="mo-pair" tabindex="-1" data-first>${side(you)}<hr>${side(them, them.bot)}</div>`, AbortSignal.timeout(3000))
    },
    async notice(text) {
      await ask('notice', text, `<div class="mo-words"><p class="mo-line" role="alert">${esc(text)}</p><div class="rc-list">${button('data-choice="ok" data-first', 'Back to the title', 'main')}</div></div>`)
    },
    async arriving({ name, mage, echo }, coming) {
      const here = new AbortController()
      const quick = new Promise<boolean>((resolve) => setTimeout(resolve, 300, false))
      if (await Promise.race([coming.then(() => true), quick])) return
      const asked = ask('foe', name, `${painting(mage, echo)}
        <div class="mo-words"><h1 class="mo-name">${esc(name)}</h1><p role="status" tabindex="-1" data-first>Loading</p></div>`, here.signal)
      await coming.finally(() => here.abort(''))
      await asked
    },
    async versus(battle, hard) {
      battleNow = battle
      const [foe, second] = battle.foes
      const level = (f: Foe) => `level ${f.level + (hard ? HARD : 0)}`
      const answer = await ask('foe', `Your opponent: ${battle.foes.map((f) => f.name).join(', then ')}`, `
        ${painting(foe.mage, foe.echo)}
        <div class="mo-words">
          <h1 class="mo-name">${esc(foe.name)}</h1>
          <p>${level(foe).replace('l', 'L')}${second ? `, then ${esc(second.name)}, ${level(second)}` : ''}${me ? `. You are level ${levelOf(me.xp)}.` : ''}</p>
          ${battle.twist ? `<p class="mo-line">${TWISTS[battle.twist]}</p>` : ''}
          <div class="rc-list">${button('data-choice="duel" data-first', 'Fight', 'main')}${button('data-choice="book"', 'Change pages', 'quiet')}${button('data-choice="back"', 'Back', 'quiet')}</div>
        </div>`)
      return answer === 'back' ? answer : ''
    },
    async fallen(name, price, ad) {
      if (price === null && !ad) return 'no'
      // No button has the focus at first: a key still meant for the duel must not choose, least of all an ad.
      return (await ask('fell', `${name} has you down`, `
        <div class="mo-words">
          <h1 class="mo-name">You fell</h1>
          <p class="mo-line">Get up with half your health? Only once.</p>
          <div class="rc-list" role="group" aria-label="Get up?" tabindex="-1" data-first>
            ${price === null ? '' : button('data-choice="ink"', `Get up for ${price}${me ? ` of ${me.ink}` : ''} ink`)}
            ${ad ? button('data-choice="ad"', `${AD}Get up: watch an ad`) : ''}
            ${button('data-choice="no"', 'Give up')}
          </div>
        </div>`)) as 'ink' | 'ad' | 'no'
    },
    async result({ outcome, name, facts, mode, earned, xp, rating, note, double }) {
      const won = outcome === 'win'
      const before = levelOf(xp.before)
      const after = levelOf(xp.after)
      const toSpend = () => {
        const points = me ? pointsLeft(me) : after - before
        return points ? `Spend ${points} ${points === 1 ? 'point' : 'points'}` : ''
      }
      const [main, other]: [Next, string][] = mode === 'story' && won ? [['ladder', 'Continue'], ['again', 'Fight again']]
        : mode === 'story' ? [['again', 'Try again'], ['ladder', 'Back to the title']]
          : [['again', mode === 'ranked' ? 'Next duel' : 'Fight again'], ['ladder', 'Back']]
      const change = rating ? rating.after - rating.before : 0
      const promoted = rating && change > 0 && rankName(rating.after) !== rankName(rating.before)
      const torn = won && mode === 'story' && battleNow && me ? battleNow.pages.filter((id) => !me!.known.includes(id)).map((id) => spellOf(id).name) : []
      const offer = `${AD}Double the ink: watch an ad`
      const asked = ask(`end rc-${outcome}`, `${WORDS[outcome]} against ${name}`, `
        <div class="mo-words">
          <h1 class="mo-name">${WORDS[outcome]}</h1>
          ${won ? '' : `<p class="mo-line">${advice(facts)}</p>`}
          <div class="mo-gains">
            <p><span class="mo-level" role="status">Level ${before}</span><span>+${earned.xp} experience</span></p>
            <div class="ui-bar" role="progressbar" aria-label="Experience"></div>
            <p><span>Ink${earned.firstWin ? ', doubled for today’s first win' : ''}</span><b class="mo-ink">+${earned.ink}</b></p>
            ${rating ? `<p><span class="${promoted ? 'mo-new' : ''}">${rankName(rating.after)}</span><b>${change < 0 ? '−' : '+'}${Math.abs(change)}</b></p>` : ''}
            ${note ? `<p class="mo-why">${esc(note)}</p>` : ''}
            ${torn.length ? `<p><span>${torn.length > 1 ? 'Choose a new page' : 'New page'}</span><span class="mo-new">${torn.join(', ')}</span></p>` : ''}
          </div>
          <div class="rc-list">
            ${button(`data-choice="${main[0]}" data-first`, main[1], 'main')}
            ${double === null ? '' : button('data-double', offer)}
            ${button(`data-choice="${other[0]}"`, other[1], 'quiet')}
          </div>
          <p class="mo-note" role="status"></p>
        </div>`, undefined, () => {
        const spend = el.querySelector<HTMLElement>('[data-spend]')
        if (!spend) return
        spend.textContent = toSpend()
        if (toSpend()) return
        spend.remove()
        first.focus({ preventScroll: true })
      })
      const el = one('.rc-end')
      const first = el.querySelector<HTMLElement>('[data-first]')!

      const bar = el.querySelector<HTMLElement>('.ui-bar')!
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
      const grow = async (from: number, to: number) => {
        bar.style.setProperty('--done', String(to))
        if (!calm) await bar.animate([{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], { duration: 700, easing: 'ease-out', pseudoElement: '::after' }).finished.catch(() => {})
      }
      void (async () => {
        let from = share(xp.before, before)
        for (let level = before; level < after; level++, from = 0) {
          await grow(from, 1)
          const line = el.querySelector('.mo-level')!
          line.textContent = `Level ${level + 1} reached`
          line.classList.add('mo-new')
        }
        if (after > before && toSpend()) first.insertAdjacentHTML('afterend', button('data-choice="book" data-spend', toSpend()))
        await grow(from, share(xp.after, after))
      })()

      const twice = el.querySelector<HTMLButtonElement>('[data-double]')
      let timer: ReturnType<typeof setInterval> | undefined
      if (twice && typeof double === 'number') {
        let left = double
        const tick = () => {
          twice.innerHTML = `${offer} (${clockText(left)})`
          if (left-- <= 0) twice.remove() // the next result brings the next offer
        }
        twice.disabled = true
        tick()
        timer = setInterval(tick, 1000)
      } else if (twice && typeof double === 'function') twice.addEventListener('click', async () => {
        twice.disabled = true
        twice.textContent = 'Playing the ad…'
        const watched = await double().catch(() => false)
        el.querySelector('.mo-note')!.textContent = watched ? 'Doubled. Well earned.' : 'The ad didn’t finish, so no extra ink this time.'
        if (watched) {
          el.querySelector('.mo-ink')!.textContent = `+${2 * earned.ink}`
          twice.remove()
        } else {
          twice.disabled = false
          twice.innerHTML = offer
        }
        first.focus({ preventScroll: true })
      })
      return (await asked.finally(() => clearInterval(timer))) as Next
    },
    inDuel(on, leaving, shared = false, ranked = false) {
      leave.querySelector('p')!.textContent = ranked ? 'Leaving counts as a loss.' : 'You give up this duel. Nothing you have earned is lost.'
      closeAll()
      together = shared
      pause.querySelector('h2')!.textContent = shared ? 'The duel goes on' : 'Paused'
      pauseButton.hidden = !on
      onLeave = leaving
    },
  }
}
