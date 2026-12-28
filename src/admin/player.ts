// One player: everything about them, and what can be done to them. Each action says what it will do before it happens.
import { MAX_POINTS, MAX_SPELL_LEVEL } from '../rules/fight.ts'
import { pointsLeft } from '../rules/growth.ts'
import { BATTLES } from '../rules/ladder.ts'
import { MAX_RATING, START_RATING } from '../rules/rank.ts'
import { spellOf } from '../rules/spells.ts'
import type { PlayerDetail } from '../wire.ts'
import { ask } from './api.ts'
import { line } from './charts.ts'
import { ago, h, moment, onDay, table, tenth, whole, type Children } from './dom.ts'
import { percent, remarks } from './logic.ts'
import { allDuels, banned, duelColumns, logColumns, rankName, type Open } from './views.ts'

const DAY = 86_400_000
const MAX_REASON = 200
const MAX_INK = 1_000_000

export const player: Open = (page) => async (place, over) => {
  const path = `/players/${place.id}`
  const show = (p: PlayerDetail, done?: string) => {
    const focused = page.contains(document.activeElement)
    page.replaceChildren(...sheet(p, show))
    // The keyboard goes on from the top of what is new, and not from the top of the page.
    if (focused) page.querySelector('h1')!.focus()
    if (done) page.querySelector('.done')!.textContent = done
  }
  if (!page.childNodes.length) page.append(h('h1', {}, `Player ${place.id}`), h('p', { class: 'results empty' }, 'Loading…'))
  show(await ask<PlayerDetail>('GET', path, undefined, over))
}

function sheet(p: PlayerDetail, changed: (p: PlayerDetail, done: string) => void): Node[] {
  const { progress, ranked } = p
  const seen = remarks(p)
  const fact = (name: string, ...value: Children[]) => h('div', {}, h('dt', {}, name), h('dd', {}, ...value))
  const next = BATTLES[p.won]
  const nameOf = (i: number) => `${i + 1}. ${BATTLES[i].foes.map((f) => f.name).join(' and ')}`
  return [
    h('p', { class: 'back' }, h('a', { href: '#players' }, 'All players')),
    h('h1', { tabindex: -1 }, p.name),
    h('p', { class: 'done gold', role: 'status' }),
    p.ban && h('p', { class: 'prose' }, banned(p.ban), `. Reason: ${p.ban.reason || 'none given'}`),
    h('div', { class: 'actions' }, actions(p, changed)),
    seen.length && h('section', {}, h('h2', {}, 'Worth a look'), h('ul', { class: 'prose' }, seen.map((s) => h('li', {}, s)))),
    h('dl', { class: 'facts' },
      fact('Player', String(p.id)),
      fact('Account', p.guest ? 'Guest, only in their browser' : p.site === 'crazygames' ? 'From CrazyGames' : 'Name and password'),
      fact('Plays on', p.site === 'crazygames' ? 'CrazyGames' : 'Our own site'),
      fact('Joined', onDay(p.joined)), fact('Last seen', ago(p.seen)),
      fact('Rating', `${p.rating}, ${rankName(p.rating)}`),
      p.imported !== null && fact('Old save', `brought over ${p.imported}`),
      fact('Level', p.level, h('small', {}, ` ${whole(progress.xp)} experience`)),
      fact('Ink', progress.ink),
      fact('Ranked duels', ranked.duels),
      ranked.duels > 0 && [
        fact('Won', percent(ranked.wins)), fact('Perfect runes', percent(ranked.perfects)),
        fact('Thrown back per duel', tenth(ranked.parries)), fact('Gave up', String(ranked.left)),
      ] as Children),
    p.ratings.length > 1 && h('section', {},
      line('Rating over time', p.ratings.map((r) => ({ at: Date.parse(r.at), value: r.rating })), moment),
      h('details', {}, h('summary', {}, 'The same as a table'), table('Rating over time', [{ head: 'When', cell: (r) => moment(r.at) }, { head: 'Rating', num: true, cell: (r) => String(r.rating) }], [...p.ratings].reverse()))),
    h('h2', {}, 'Story'),
    h('p', { class: 'prose' }, `Won ${p.won} of ${BATTLES.length} battles${progress.hard.length ? `, ${progress.hard.length} of them also on Hard` : ''}. ${next ? `Next is ${nameOf(p.won)}.` : 'The story is finished.'}`),
    p.won > 0 && h('details', {}, h('summary', {}, 'Battles won'), h('ol', { class: 'battles' }, BATTLES.slice(0, p.won).map((b, i) => h('li', {}, nameOf(i).replace(/^\d+\. /, ''), progress.hard.includes(b.id) && h('small', {}, ' also on Hard'))))),
    h('h2', {}, 'Spells and points'),
    h('p', { class: 'prose' }, `Points: health ${progress.points.health}, mana ${progress.points.mana}, guard ${progress.points.guard}, each of ${MAX_POINTS}. ${Math.max(0, pointsLeft(progress))} not spent.`),
    table('Spells', [
      { head: 'Spell', main: true, cell: (id) => spellOf(id).name },
      { head: `Level, of ${MAX_SPELL_LEVEL}`, num: true, cell: (id) => progress.spells[id] ?? 1 },
      { head: 'In the book', cell: (id) => progress.equipped.includes(id) && 'Yes' },
    ], [...progress.known].sort((a, b) => Number(progress.equipped.includes(b)) - Number(progress.equipped.includes(a)))),
    h('h2', {}, 'Latest duels'),
    table('Latest duels', duelColumns(true), p.duels20, { empty: 'No duels yet.' }),
    p.duels20.length > 0 && h('p', {}, h('a', { href: allDuels(p.id) }, 'All their duels')),
    h('h2', {}, 'What was done to this account'),
    table('Log of this player', logColumns(true), p.log, { empty: 'Nothing.' }),
  ].flat().filter((n): n is HTMLElement => n instanceof Node)
}

/** A question in front of the page. run does it, and may return something that has to be read before the dialog closes. */
function dialog(title: string, parts: Children[], { button, danger = false, run }: { button: string; danger?: boolean; run: () => Promise<Children[] | void> }): void {
  let busy = false, close = () => box.close()
  const problem = h('p', { class: 'bad', role: 'alert' })
  const yes = h('button', { class: danger ? 'danger' : 'main' }, button)
  const no = h('button', { type: 'button', onclick: () => close() }, 'Cancel')
  const form = h('form', { onsubmit: async (event: Event) => {
    event.preventDefault()
    if (busy) return
    busy = yes.disabled = no.disabled = true
    problem.textContent = ''
    try {
      const told = await run()
      if (!told) return close()
      box.setAttribute('closedby', 'none')
      form.replaceChildren(h('h2', { id: 'asked' }, title), ...told.flat() as Node[], h('div', { class: 'actions' }, h('button', { type: 'button', class: 'main', onclick: () => close() }, 'Done')))
    } catch (error) {
      busy = yes.disabled = no.disabled = false
      problem.textContent = (error as Error).message
    }
  } }, h('h2', { id: 'asked' }, title), ...parts, problem, h('div', { class: 'actions' }, yes, no))
  // Escape would hide an answer that is still on its way, or a code that is shown only once.
  const box = h('dialog', { 'aria-labelledby': 'asked', onclose: () => {
    box.remove()
    // The button that opened this may be gone.
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('main h1')?.focus()
  }, oncancel: (event: Event) => { if (busy) event.preventDefault() } }, form)
  document.body.append(box)
  box.showModal()
}

function actions(p: PlayerDetail, changed: (p: PlayerDetail, done: string) => void): HTMLElement[] {
  const path = `/players/${p.id}`
  const who = () => h('strong', {}, `${p.name} (player ${p.id})`)
  const send = async (what: string, body: object, done: string) => changed(await ask<PlayerDetail>('POST', `${path}/${what}`, body), done)
  const action = (text: string, open: () => void, danger = false) => h('button', { type: 'button', class: danger && 'danger', onclick: open }, text)
  const field = (label: string, input: HTMLElement) => h('label', { class: 'field' }, label, input)

  const ban = () => {
    const reason = h('textarea', { required: true, maxlength: MAX_REASON, rows: 3 })
    const lengths = { '1': '1 day', '7': '7 days', '30': '30 days', '': 'For good' }
    const choices = Object.entries(lengths).map(([value, text]) => h('label', {}, h('input', { type: 'radio', name: 'days', value, checked: value === '7', autofocus: value === '7' }), text))
    const days = () => Number(choices.map((c) => c.querySelector('input')!).find((i) => i.checked)!.value) || null
    const until = () => (days() ? `until ${moment(Date.now() + days()! * DAY)}` : 'for good')
    const what = h('p', { 'aria-live': 'polite' })
    const tell = () => what.replaceChildren(who(), ` can’t play ranked duels, and is off the leaderboard, ${until()}. Story and friends’ duels stay open to them.${p.ban ? ' This replaces the ban they have now.' : ''}`)
    choices.forEach((c) => c.addEventListener('change', tell))
    tell()
    dialog(p.ban ? 'Change the ban' : 'Ban a player', [h('fieldset', {}, h('legend', {}, 'For how long'), choices), field('Reason. The player reads this', reason), what], {
      button: 'Ban', danger: true, run: () => send('ban', { days: days(), reason: reason.value.trim() }, 'The ban is saved.'),
    })
  }
  const unban = () => dialog('Lift the ban', [h('p', {}, who(), ' can play ranked duels again at once, and is back on the leaderboard with their rating of ', String(p.rating), '.')], {
    button: 'Lift the ban', run: () => send('unban', {}, 'The ban is lifted.'),
  })
  const rename = () => {
    const input = h('input', { required: true, maxlength: 20, pattern: '[A-Za-z0-9_. ]{1,20}', title: 'Up to 20 letters, digits, spaces, dots or underscores', autocomplete: 'off', value: p.name })
    dialog('Rename a player', [field('New name', input), h('p', {}, who(), ' gets this name everywhere others see them, and on the leaderboard. The game tells them so.', !p.guest && p.site === 'site' && ' They keep signing in with the name they chose.')], {
      button: 'Rename', run: () => send('name', { name: input.value.trim() }, 'Renamed.'),
    })
  }
  /** Rating and ink: a number, and a sentence that follows it. */
  const number = (title: string, label: string, now: number, [min, max]: [number, number], tell: (n: number) => string, save: (n: number) => Promise<void>) => {
    const input = h('input', { type: 'number', required: true, min, max, step: 1, value: now, oninput: () => write() })
    const what = h('p', { 'aria-live': 'polite' })
    const write = () => what.replaceChildren(who(), input.validity.valid ? tell(Number(input.value)) : ` has ${whole(now)} now. Type a whole number from ${whole(min)} to ${whole(max)}.`)
    write()
    dialog(title, [field(label, input), what], { button: title, run: () => save(Number(input.value)) })
  }
  const rating = () => number('Change rating', 'New rating', p.rating, [START_RATING, MAX_RATING],
    (n) => ` goes from ${p.rating}, ${rankName(p.rating)}, to ${n}, ${rankName(n)}. It counts from their next ranked duel, and on the leaderboard at once.`, (n) => send('rating', { rating: n }, `The rating is now ${n}.`))
  const ink = () => number('Change ink', 'New amount of ink', p.progress.ink, [0, MAX_INK],
    (n) => ` goes from ${whole(p.progress.ink)} to ${whole(n)} ink. Ink pays for spell upgrades. What they have bought stays.`, (n) => send('ink', { ink: n }, `They now have ${whole(n)} ink.`))
  const recovery = () => dialog('New recovery code', [h('p', {}, 'Makes a new code for ', who(), '. With it they can choose a new password. Their old code stops working at once.'), h('p', {}, 'Only give it to somebody you are sure owns this account.')], {
    button: 'Make a new code', run: async () => {
      const { recovery } = await ask<{ recovery: string }>('POST', `${path}/recovery`)
      const told = h('span', { role: 'status' })
      const code = h('output', { class: 'code' }, recovery)
      const copy = async () => {
        try {
          await navigator.clipboard.writeText(recovery)
          told.textContent = 'Copied.'
        } catch {
          getSelection()?.selectAllChildren(code)
          told.textContent = 'This browser doesn’t allow it. The code is selected: copy it yourself.'
        }
      }
      return [h('p', {}, 'Send this to ', who(), '. It is shown only now.'), code, h('p', {}, h('button', { type: 'button', onclick: copy }, 'Copy'), ' ', told)]
    },
  })
  const remove = () => {
    const input = h('input', { required: true, autocomplete: 'off', spellcheck: 'false', oninput: () => check() })
    const check = () => input.setCustomValidity(input.value === p.name ? '' : 'This is not the name above.')
    check()
    dialog('Delete a player', [
      h('p', {}, 'Deletes ', who(), ` for good: the account and its sign-in, the rating of ${p.rating}, level ${p.level}, ${p.won} won battles, all spells and ${whole(p.progress.ink)} ink. Their duels stay in the statistics without them.`),
      h('p', {}, 'This can’t be undone. A deleted player can start again as a new one, so to keep somebody out, ban them instead.'),
      field('Type their name to confirm', input),
    ], { button: 'Delete for good', danger: true, run: async () => {
      await ask('DELETE', path)
      location.hash = '#players'
    } })
  }
  return [
    action(p.ban ? 'Change ban' : 'Ban', ban, true), ...(p.ban ? [action('Lift ban', unban)] : []),
    action('Rename', rename), action('Change rating', rating), action('Change ink', ink),
    // Only somebody with a password can have lost it.
    ...(!p.guest && p.site === 'site' ? [action('New recovery code', recovery)] : []),
    action('Delete', remove, true),
  ]
}
