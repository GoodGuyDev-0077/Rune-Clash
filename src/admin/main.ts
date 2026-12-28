// The admin page. Everything it shows comes from server/admin.ts, and nothing without the admin's key.
import '@fontsource/alegreya-sans/latin-500.css'
import '@fontsource/alegreya-sans/latin-700.css'
import '@fontsource/alegreya-sans/latin-800.css'
import './admin.css'
import { ask, Failure, session, waiting } from './api.ts'
import { h } from './dom.ts'
import { hashOf, placeOf, VIEWS, type View } from './logic.ts'
import { player } from './player.ts'
import { OPEN, type Go, type Open } from './views.ts'

const slow = h('p', { class: 'slow', role: 'status', hidden: true })
const views = h('nav', { 'aria-label': 'Views' }, (Object.keys(VIEWS) as View[]).map((view) => h('a', { href: `#${view}` }, VIEWS[view])))
const leave = h('button', { type: 'button', onclick: () => { session.end(); signIn() } }, 'Sign out')
const header = h('header', {}, h('strong', {}, 'Runeclash'), views, leave)
const failed = h('div', { class: 'failed', role: 'alert' })
const main = h('main', {})
document.querySelector('#app')!.append(header, slow, failed, main)

let clock: ReturnType<typeof setInterval>
waiting.changed = (since) => {
  clearInterval(clock)
  slow.hidden = since === null
  if (since === null) return slow.replaceChildren()
  // The seconds are for the eyes only: a screen reader would read out each of them.
  const seconds = h('span', { 'aria-hidden': 'true' })
  const count = () => { seconds.textContent = ` ${Math.round((Date.now() - since) / 1000)} s so far.` }
  slow.replaceChildren('The server sleeps when nobody plays. It is waking up, which takes up to a minute and a half. This page keeps trying.', seconds)
  count()
  clock = setInterval(count, 1000)
}

let shown = ''
let update: ReturnType<Open>
let over = new AbortController()

const go: Go = (query, replace = false) => {
  const hash = hashOf(placeOf(location.hash).view, query)
  if (!replace) return void (location.hash = hash)
  history.replaceState(null, '', hash)
  void show()
}

async function show(): Promise<void> {
  if (!session.token) return signIn()
  over.abort()
  over = new AbortController()
  const { signal } = over
  const place = placeOf(location.hash)
  const key = place.id === null ? place.view : `player ${place.id}`
  if (key !== shown) {
    document.querySelectorAll('dialog').forEach((d) => d.close())
    const page = h('div', {})
    main.replaceChildren(page)
    update = (place.id === null ? OPEN[place.view] : player)(page, go)
    if (shown) {
      scrollTo(0, 0)
      const title = page.querySelector('h1')
      title?.setAttribute('tabindex', '-1')
      title?.focus()
    }
    shown = key
    document.title = `${place.id === null ? VIEWS[place.view] : `Player ${place.id}`} – Runeclash admin`
    for (const link of views.querySelectorAll('a')) link.ariaCurrent = link.hash === `#${place.view}` ? 'page' : null
  }
  header.hidden = false
  failed.replaceChildren()
  main.classList.remove('failed')
  main.setAttribute('aria-busy', 'true')
  try {
    await update(place, signal)
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof Failure && error.code === 'signedOut') {
      session.end()
      return signIn('You have been signed out. Sign in again to go on.')
    }
    if (!(error instanceof Failure)) console.error(error)
    // What is still there belongs to another question.
    main.classList.add('failed')
    failed.replaceChildren(h('p', {}, error instanceof Failure ? error.message : 'Something on this page went wrong.'), h('button', { type: 'button', onclick: show }, 'Try again'))
  } finally {
    if (!signal.aborted) main.removeAttribute('aria-busy')
  }
}

function signIn(why = ''): void {
  over.abort()
  shown = ''
  header.hidden = true
  failed.replaceChildren()
  main.classList.remove('failed')
  main.removeAttribute('aria-busy')
  document.title = 'Runeclash admin'
  document.querySelectorAll('dialog').forEach((d) => d.close())
  const key = h('input', { type: 'password', required: true, autocomplete: 'current-password' })
  const problem = h('p', { class: 'bad', role: 'alert' }, why)
  const enter = h('button', { class: 'main' }, 'Sign in')
  main.replaceChildren(h('form', { class: 'signin', onsubmit: async (event: Event) => {
    event.preventDefault()
    enter.disabled = true
    problem.textContent = ''
    try {
      session.start((await ask<{ token: string }>('POST', '/login', { key: key.value })).token)
      await show()
    } catch (error) {
      problem.textContent = (error as Error).message
      enter.disabled = false
      key.select()
    }
  } }, h('h1', {}, 'Runeclash admin'), h('label', { class: 'field' }, 'Admin key', key), enter, problem))
  key.focus()
}

addEventListener('hashchange', show)
void show()
