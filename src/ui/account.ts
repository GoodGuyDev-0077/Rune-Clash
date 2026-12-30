// The leaderboard, and signing in.
import { levelOf } from '../rules/growth.ts'
import { portal } from '../portal.ts'
import type { Account, AccountScreens, Progress } from '../types.ts'
import type { Ban, BoardRow } from '../wire.ts'
import { esc, rankName, status, waking } from './screens.ts'
import './account.css' // after the one of the screens

/** As in server/accounts.ts, which decides. Here the player only hears it sooner. */
const NAME_RULE = /^[a-z\d](?:[\w.]| (?! )){1,14}[a-z\d]$/i
const MIN_PASSWORD = 8
const MAX_PASSWORD = 100
/** Seconds before anybody is told that the server sleeps, and between two tries to get the board. */
const QUIET = 2
const AGAIN = 3

const button = (attributes: string, text: string, look = '') => `<button type="button" class="ui-button ${look}" ${attributes}>${text}</button>`
const submit = (text: string, look = 'main') => `<button class="ui-button ${look}">${text}</button>`
const WAIT = `<div class="ac-wait">${status('')}</div>`
/** Rows of numbers under these. The rank also stands below the name, for narrow screens. */
const HEAD = '<tr><th scope="col"><span class="sr-only">Place</span></th><th scope="col">Name</th><th scope="col" class="ac-rank">Rank</th><th scope="col">Rating</th><th scope="col">Level</th><th scope="col">Wins</th></tr>'

export const banText = ({ until, reason }: Ban) =>
  `You are banned from ranked duels and the leaderboard ${until ? `until ${new Date(until).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}` : 'for good'}.${reason ? ` Reason: ${reason}` : ''}`

const row = ({ place, name, rating, level, wins, you }: BoardRow) => {
  const cells = (values: (number | string)[], cls = '') => values.map((v) => `<td class="${cls}">${esc(String(v))}</td>`).join('')
  return `<tr class="${you ? 'ac-you' : ''}">${cells([place])}<th scope="row">${esc(name)}${you ? '<span class="sr-only">, you</span>' : ''}<small>${rankName(rating)}</small></th>${cells([rankName(rating)], 'ac-rank')}${cells([rating, level, wins])}</tr>`
}

const field = (name: string, label: string, attributes: string, hint = '') => `
  <div class="ac-field">
    <label for="ac-${name}">${label}</label>
    <div><input id="ac-${name}" name="${name}" aria-describedby="ac-${name}-hint ac-${name}-wrong" autocapitalize="none" spellcheck="false" ${attributes}>${name === 'password' ? '<button type="button" data-show aria-pressed="false" aria-label="Show password">Show</button>' : ''}</div>
    <p id="ac-${name}-hint">${hint}</p>
    <p id="ac-${name}-wrong" class="ac-wrong" role="alert"></p>
  </div>`
const NAME = field('name', 'Name', 'autocomplete="username"')
const NEW_NAME = field('name', 'Name', 'autocomplete="username" maxlength="16"', '3 to 16 letters or digits. Don’t use your real name.')
const PASSWORD = field('password', 'Password', 'type="password" autocomplete="current-password"')
const newPassword = (label: string) => field('password', label, `type="password" autocomplete="new-password" minlength="${MIN_PASSWORD}"`, `At least ${MIN_PASSWORD} characters.`)

/** wait: nobody knows yet who they are. code: the recovery code, shown once. gone: the account was deleted. */
type Step = 'wait' | 'signup' | 'login' | 'recover' | 'code' | 'home' | 'delete' | 'gone'

/** refresh: the account has changed. */
export function createAccountScreens(root: HTMLElement, account: Account, progress: Progress): AccountScreens & { refresh(): void } {
  let refresh = () => {}

  /** A full screen that is left through closed. back: what the button and Escape do. */
  function screen(cls: string, label: string, html: string) {
    const el = document.createElement('section')
    el.className = `rc-screen ac-screen ${cls}`
    el.setAttribute('aria-label', label)
    el.tabIndex = -1 // a click beside the fields leaves the keyboard here
    el.innerHTML = `<div class="ui-scrim left"></div>${button('', 'Back', 'quiet ac-back')}${html}`
    root.append(el)
    const over = new AbortController()
    const { signal } = over
    const it = { el, signal, back: () => over.abort(), closed: new Promise<void>((done) => signal.addEventListener('abort', () => { el.remove(); refresh = () => {}; done() })) }
    const back = el.querySelector<HTMLButtonElement>('.ac-back')!
    back.addEventListener('click', () => it.back())
    el.addEventListener('keydown', (event) => {
      if (event.repeat && event.key === 'Enter') event.preventDefault() // it was meant for the screen before
      if (event.key === 'Escape' && !event.repeat) {
        event.preventDefault()
        if (!back.disabled) it.back()
      } else if (event.target instanceof HTMLInputElement) event.stopPropagation() // what is typed is nobody else's
    })
    // A phone's keyboard covers the page without making it smaller.
    const view = window.visualViewport
    const fit = (event: Event) => {
      const covered = view!.scale === 1 && innerHeight - view!.height > 100
      el.style.height = covered ? `${view!.height}px` : ''
      el.style.top = covered ? `${view!.offsetTop}px` : ''
      if (covered && event.type === 'resize' && el.contains(document.activeElement)) document.activeElement!.scrollIntoView({ block: 'center' })
    }
    for (const type of ['resize', 'scroll']) view?.addEventListener(type, fit, { signal })
    return it
  }

  /** Says in el that the arena is waking, if this takes long. */
  async function patiently<T>(el: Element, work: Promise<T>): Promise<T> {
    const box = el.querySelector('.ac-wait')!
    let seconds = 0
    const timer = setInterval(() => {
      if (++seconds < QUIET) return
      box.classList.add('ac-on')
      waking(box, seconds)
    }, 1000)
    try {
      return await work
    } finally {
      clearInterval(timer)
      box.classList.remove('ac-on')
      box.querySelector('.rc-status')!.textContent = ''
    }
  }
  /** Tries until it works, or the screen is closed: null then. */
  async function insist<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | null> {
    while (!signal.aborted) {
      try {
        if (await account.reach(90)) return await work()
      } catch {} // the next try may work
      await new Promise((again) => setTimeout(again, AGAIN * 1000))
    }
    return null
  }

  return {
    refresh: () => refresh(),

    async board() {
      const { el, signal, closed } = screen('ac-board', 'Leaderboard', `
        <h1>Leaderboard</h1>
        ${WAIT}
        <p class="ac-news" role="status"></p>
        <table hidden><thead>${HEAD}</thead><tbody tabindex="0" aria-label="The best hundred"></tbody><tfoot></tfoot></table>`)
      const back = el.querySelector<HTMLElement>('.ac-back')!
      back.focus({ preventScroll: true })
      void patiently(el, insist(signal, () => account.board())).then((board) => {
        if (!board || signal.aborted) return
        const { top, me } = board
        const ban = account.me?.ban
        el.querySelector('.ac-news')!.textContent = ban ? banText(ban)
          : !top.length ? 'Nobody is on the board yet. Be the first.'
            : !me ? 'Win a place with your first ranked duel.' : ''
        if (!top.length) return
        const list = el.querySelector('tbody')!
        list.innerHTML = top.map(row).join('')
        if (me && !top.some((r) => r.you)) el.querySelector('tfoot')!.innerHTML = row({ ...me, you: true })
        el.querySelector('table')!.hidden = false
        if (document.activeElement === back) list.focus({ preventScroll: true }) // the arrow keys scroll it
      })
      return closed
    },

    async account() {
      const it = screen('ac-account', 'Your account', '<div class="ac-scroll"><div class="ac-body"></div></div>')
      const { el, signal, closed } = it
      const leave = it.back
      const body = el.querySelector<HTMLElement>('.ac-body')!
      const back = el.querySelector<HTMLButtonElement>('.ac-back')!
      let step: Step = 'wait'
      /** Goes up with every step, so that an answer that comes too late changes nothing. */
      let turn = 0
      let working = false
      let recovery = ''

      const { passwords } = portal
      const guest = () => account.me?.guest ?? true
      const first = (): Step => (!passwords ? 'home' : guest() ? 'signup' : 'home')
      const name = () => esc(account.me?.name ?? progress.name)
      const loss = () => {
        if (!guest() || !(progress.xp || progress.won || progress.ink)) return ''
        return `<p class="ac-loss">What you won here as a guest will be lost: level&nbsp;${levelOf(progress.xp)}, ${rankName(progress.rating)} and ${progress.ink}&nbsp;ink. To keep it, create an account instead.</p>`
      }
      const foot = () => `<p class="ac-foot">${account.me ? '<button type="button" data-go="delete">Delete account</button>' : ''}<a href="${import.meta.env.BASE_URL}privacy.html" target="_blank" rel="noopener">What we keep about you</a></p>`
      const form = (fields: string, buttons: string) => `<form novalidate>${fields}<p class="ac-wrong" role="alert"></p>${WAIT}<div class="ac-buttons">${buttons}</div></form>`

      const steps: Record<Step, () => string> = {
        wait: () => `<h1 class="ac-name">${name()}</h1>${WAIT}`,
        signup: () => `
          <h1>Create an account</h1>
          <p>Keep your progress on any device, and your own name on the leaderboard.</p>
          ${form(NEW_NAME + newPassword('Password'), submit('Create account') + button('data-go="login"', 'I have an account', 'quiet'))}
          ${foot()}`,
        login: () => `
          <h1>Sign in</h1>
          ${loss()}
          ${form(NAME + PASSWORD, submit('Sign in') + button('data-go="recover"', 'Forgot your password?', 'quiet'))}`,
        recover: () => `
          <h1>Forgot your password?</h1>
          ${loss()}
          ${form(NAME + field('code', 'Recovery code', 'autocomplete="off"') + newPassword('New password'), submit('Set new password'))}`,
        code: () => `
          <h1>Your recovery code</h1>
          <b class="rc-code">${esc(recovery)}</b>
          <p>If you forget your password, this is the only way back in. It is only shown now, so save it somewhere safe.</p>
          <div class="ac-buttons">${button('data-saved', 'I have saved it', 'main')}${button('data-copy', 'Copy')}</div>
          <p class="sr-only" role="status"></p>`,
        home: () => {
          const { me } = account
          return `
          <h1 class="ac-name">${name()}</h1>
          <p>${rankName(progress.rating)}, rating ${progress.rating}</p>
          ${me?.ban ? `<p class="ac-loss">${esc(banText(me.ban))}</p>` : `<p>${me?.place ? `Place ${me.place} on the leaderboard` : 'Win a place on the leaderboard with your first ranked duel.'}</p>`}
          ${passwords ? '' : `<p>${me?.portal ? 'Your CrazyGames account keeps everything.' : 'Log in to CrazyGames, and your account there keeps everything.'}</p>`}
          ${passwords ? `<p class="ac-wrong" role="alert"></p>${WAIT}<div class="ac-buttons">${button('data-out', 'Sign out')}</div>` : ''}
          ${foot()}`
        },
        delete: () => `
          <h1>Delete your account?</h1>
          <p>Your level, spells, ink, story and rank will be gone for good, on every device.</p>
          ${form(guest() || account.me!.portal ? '' : `<input name="name" autocomplete="username" value="${name()}" hidden>${PASSWORD}`, submit('Delete for good', '') + button('data-back', 'Keep it', 'quiet'))}`,
        gone: () => `
          <h1>Your account is deleted</h1>
          <p>You can start again as a new mage at any time.</p>
          <div class="ac-buttons">${button('data-back', 'Back to the title', 'main')}</div>`,
      }

      function show(to: Step): void {
        step = to
        turn++
        body.innerHTML = steps[to]()
        body.parentElement!.scrollTop = 0
        back.hidden = to === 'code' || to === 'gone' // the code must not be left by mistake
      }
      function go(to: Step): void {
        show(to)
        const heading = body.querySelector('h1')!
        heading.tabIndex = -1
        // On a phone the keyboard would jump up before anything has been read.
        const input = matchMedia('(pointer: coarse)').matches ? null : body.querySelector<HTMLElement>('input:not([hidden])')
        ;(input ?? heading).focus({ preventScroll: true })
      }
      it.back = () => {
        if (step === 'code') return
        if (step === 'login' || step === 'delete') go(first())
        else if (step === 'recover') go('login')
        else leave()
      }

      const say = (where: Element, text: string) => { where.textContent = text }
      /** Does what a button says once the server is awake, or at once if it can be done offline. fail tells the player why it didn't work. */
      async function run(work: () => Promise<Step | null>, fail: (message: string) => void, offline = false): Promise<void> {
        const mine = turn
        const buttons = [...body.querySelectorAll<HTMLButtonElement>('button')]
        if (document.activeElement instanceof HTMLButtonElement) el.focus({ preventScroll: true }) // a button that waits would drop it
        for (const b of buttons) b.disabled = true
        try {
          await patiently(body, (async () => {
            if (!offline && !(await account.reach(90))) throw new Error('The arena can’t be reached. Check your connection, then try again.')
            if (mine !== turn || signal.aborted) return
            working = back.disabled = true // or a new recovery code would never be seen
            const next = await work()
            if (next) go(next)
            else leave()
          })())
        } catch (error) {
          if (mine !== turn || signal.aborted) return
          for (const b of buttons) b.disabled = false
          fail((error as Error).message)
        } finally {
          working = back.disabled = false
        }
      }

      el.addEventListener('submit', (event) => {
        event.preventDefault()
        const form = event.target as HTMLFormElement
        const input = (of: string) => form.querySelector<HTMLInputElement>(`[name="${of}"]:not([hidden])`)
        const name = input('name')?.value.trim() ?? ''
        const code = input('code')?.value.trim() ?? ''
        const password = input('password')?.value ?? ''
        const fresh = step === 'signup' || step === 'recover'
        /** of: the field that is wrong, if it is a single one. */
        const wrong = (of: string | null, text: string) => {
          const bad = of && input(of)
          if (bad) bad.setAttribute('aria-invalid', 'true')
          say(bad ? form.querySelector(`#ac-${of}-wrong`)! : form.querySelector(':scope > .ac-wrong')!, text)
          ;(bad || form.querySelector<HTMLElement>('input:not([hidden]), button'))?.focus()
        }
        for (const p of form.querySelectorAll('.ac-wrong')) p.textContent = ''
        for (const i of form.querySelectorAll('input')) i.removeAttribute('aria-invalid')
        if (input('name') && !name) return wrong('name', step === 'signup' ? 'Choose a name.' : 'Type your name.')
        if (step === 'signup' && !NAME_RULE.test(name)) return wrong('name', 'A name has 3 to 16 letters or digits. Single spaces, _ and . can stand between them.')
        if (input('code') && !code) return wrong('code', 'Type your recovery code.')
        if (input('password') && !password) return wrong('password', fresh ? 'Choose a password.' : 'Type your password.')
        if (fresh && (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)) return wrong('password', `Use ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`)
        void run(async () => {
          if (step === 'login') await account.logIn(name, password)
          else if (step === 'delete') {
            await account.remove(password || null)
            return 'gone'
          } else {
            recovery = step === 'signup' ? await account.signUp(name, password) : await account.recover(name, code, password)
            return 'code'
          }
          return 'home'
        }, (message) => {
          // Under the field it speaks of, or below them all when it speaks of two.
          const about = Object.entries({ name: 'name', code: 'recovery code', password: 'password' }).filter(([, word]) => message.includes(word))
          wrong(about.length === 1 ? about[0][0] : null, message)
        })
      })

      el.addEventListener('click', async ({ target }) => {
        const pressed = (target as Element).closest<HTMLElement>('button')
        if (!pressed) return
        const { go: to, show: reveal, saved, copy, out, back: away } = pressed.dataset
        if (to) go(to as Step)
        else if (saved !== undefined) {
          recovery = ''
          go('home')
        } else if (away !== undefined) it.back()
        else if (reveal !== undefined) {
          const input = pressed.parentElement!.querySelector('input')!
          const on = input.type === 'password'
          input.type = on ? 'text' : 'password'
          pressed.textContent = on ? 'Hide' : 'Show'
          pressed.setAttribute('aria-pressed', String(on))
        } else if (copy !== undefined) {
          getSelection()!.selectAllChildren(body.querySelector('.rc-code')!)
          const copied = await (navigator.clipboard?.writeText(recovery).then(() => true, () => false) ?? document.execCommand('copy'))
          pressed.textContent = copied ? 'Copied' : 'Copy the marked code'
          say(body.querySelector('[role="status"]')!, pressed.textContent)
        } else if (out !== undefined) void run(async () => {
          await account.logOut()
          return null
        }, (message) => {
          say(body.querySelector('.ac-wrong')!, message)
          pressed.focus()
        }, true)
      })

      refresh = () => {
        if (working || (step !== 'wait' && step !== 'home' && step !== 'signup')) return
        if (step === 'wait' && !account.me) return
        const next = first()
        if (next !== step) return go(next)
        if (step === 'signup') { // somebody may be typing
          body.querySelector('.ac-foot')!.outerHTML = foot()
          return
        }
        const at = [...body.querySelectorAll('button, a, h1')].indexOf(document.activeElement!)
        show(next)
        body.querySelectorAll<HTMLElement>('button, a, h1')[at]?.focus({ preventScroll: true })
      }

      // Without passwords there is nothing to find out first.
      if (account.me || !passwords) go(first())
      else {
        go('wait')
        void patiently(body, insist(signal, async () => {})).then(() => { if (step === 'wait' && !signal.aborted) go(first()) })
      }
      return closed
    },
  }
}
