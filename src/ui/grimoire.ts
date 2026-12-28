// The grimoire: spells are chosen, practised and improved here, and the mage grows.
import '@fontsource-variable/grenze-gotisch'
import './grimoire.css'
import { FULL, IDLE, MANA_POINT, MAX_POINTS, NO_POWER, newFight, PAGES, step, type Power } from '../rules/fight.ts'
import { levelOf, MAX_LEVEL, pointsLeft, powerOf, upgradeCost, xpFor } from '../rules/growth.ts'
import { BATTLES } from '../rules/ladder.ts'
import { GLYPHS, pathLength, recognise, type Point, type Tier } from '../rules/rune.ts'
import { RATE, SPELLS, spellOf, type Spell } from '../rules/spells.ts'
import { saveProgress } from '../save.ts'
import type { GrimoireBook, Progress, Sound } from '../types.ts'
import { ELEMENT_COLOR, ELEMENT_ICON, ink } from './icons.ts'

/** Good runes needed to bind a page. The guide fades with each. */
const LESSONS = 3
const WORD: Record<Tier, string> = { perfect: 'Perfect', steady: 'Steady', fizzle: 'Fizzle' }

/** The elements of a spell, as small signs. */
const signs = (s: Spell) => `<span class="gr-signs" aria-hidden="true">${s.weave.map((e) => `<svg viewBox="0 0 64 64"><path fill="${ELEMENT_COLOR[e]}" fill-rule="evenodd" d="${ELEMENT_ICON[e]}"/></svg>`).join('')}</span>`
const inkOf = (s: Spell) => `gr-ink-${s.weave.join('-')}`
const pathOf = (points: Point[]) => 'M' + points.map((p) => `${p.x} ${p.y}`).join('L')
const typeName = (s: Spell) => {
  const name = s.weight === 'normal' ? s.type : `${s.weight} ${s.type}`
  return name[0].toUpperCase() + name.slice(1)
}
const seconds = (ticks: number) => `${Math.round((ticks / RATE) * 100) / 100} s`

/** One line of light. */
const runePaths = (s: Spell) => ['gr-glow', 'gr-light'].map((name) => `<path class="${name}" stroke="url(#${inkOf(s)})" d="${pathOf(GLYPHS[s.id])}"/>`).join('')
const rune = (s: Spell) => `<svg class="gr-rune" viewBox="-70 -70 1140 1140" aria-hidden="true">${runePaths(s)}</svg>`

const INKS = `<svg class="gr-inks" width="0" height="0" aria-hidden="true">${[...new Map(SPELLS.map((s) => [inkOf(s), s.weave]))].map(([id, weave]) => ink(id, weave)).join('')}</svg>`

const about = (s: Spell) => `
  <h2>${s.name}</h2>
  <p class="gr-text">${signs(s)}<span class="sr-only">${s.weave.join(' and ')}. </span>${typeName(s)}. ${s.text}</p>`

/** A spell's power and its page's rest at a level, asked of the rules themselves so that the two never disagree. */
export function atLevel(s: Spell, level: number): { power: number; rest: number } {
  const fight = newFight([[s.id], [s.id]], { powers: [{ ...NO_POWER, spells: { [s.id]: level } }, NO_POWER] })
  const [me] = fight.fighters
  me.mana = FULL
  const events = step(fight, [{ ...IDLE, cast: { page: 0, tier: 'steady' } }, IDLE])
  const rest = me.ready[0] - fight.tick - s.windup
  for (;;) {
    if (me.ward) return { power: me.ward.left, rest }
    for (const e of events) if (e.type === 'launch') return { power: e.shot.power, rest }
    events.push(...step(fight, [IDLE, IDLE]))
  }
}

const levelIn = (p: Progress, s: Spell) => p.spells[s.id] ?? 1
const canUpgrade = (p: Progress, id: string) => p.ink >= (upgradeCost(p.spells[id] ?? 1) ?? Infinity)

/** Points to spend or an upgrade within reach: worth a sign wherever the book is opened from. */
export const growthWaiting = (p: Progress) => (pointsLeft(p) > 0 && Object.values(p.points).some((n) => n < MAX_POINTS)) || p.known.some((id) => canUpgrade(p, id))

/** What a spell does, costs and takes. A volley says how many missiles: 3 × 5. */
function facts(s: Spell, level: number): string {
  const { power, rest } = atLevel(s, level)
  return `<p class="gr-facts"><span><b>${s.count > 1 ? `${s.count} × ${power}` : power}</b> ${s.type === 'ward' ? 'stopped' : 'damage'}</span> <span><b>${s.mana}</b> mana</span> <span><b>${seconds(rest)}</b> rest</span></p>`
}

function upgrade(p: Progress, s: Spell): string {
  const level = levelIn(p, s)
  const cost = upgradeCost(level)
  return `<p class="gr-level" role="status">Level ${level}${cost === null ? ', as strong as it gets' : ''}</p>
    ${cost === null ? '' : p.ink >= cost ? `<button type="button" class="ui-button" data-do="upgrade">Improve for ${cost} ink</button><span class="gr-dim">You have ${p.ink}</span>` : `<span class="gr-dim">The next needs ${cost} ink. You have ${p.ink}.</span>`}`
}

/** Where a missing page can be won: in the next battle that offers it, or in one won before. */
function holder(p: Progress, s: Spell): { name: string; how: string } {
  const all = BATTLES.filter((b) => b.pages.includes(s.id))
  const battle = all.find((b) => BATTLES.indexOf(b) >= p.won) ?? all[0]
  const foe = battle.foes.at(-1)!
  if (battle.chapter > (BATTLES[p.won] ?? battle).chapter) return { name: `Chapter ${battle.chapter}`, how: `Someone in chapter ${battle.chapter} has this page.` }
  return { name: foe.name, how: `${foe.name} has this page. Win ${BATTLES.indexOf(battle) < p.won ? 'that duel again' : 'the duel'}, and you may take it.` }
}

type Attribute = keyof Progress['points']

/** What a mage with this power starts a duel with, in the numbers a player sees. */
function body(power: Power): Record<Attribute, number> {
  const [me] = newFight([['ember'], ['ember']], { powers: [power, NO_POWER] }).fighters
  return { health: me.fullHealth, mana: (me.manaRate * 10 + me.manaExtra) / 10, guard: Math.round((me.fullGuard / FULL) * 100) }
}

const ATTRIBUTES: { key: Attribute; name: string; now(n: number): string; adds(n: number): string }[] = [
  { key: 'health', name: 'Health', now: (n) => `${n}`, adds: (n) => `${n} health` },
  { key: 'mana', name: 'Mana', now: (n) => `${n} a second`, adds: (n) => `${n} a second, and pages rest ${MANA_POINT}% less` },
  { key: 'guard', name: 'Guard', now: (n) => `${n}%`, adds: (n) => `${n}%, and it throws back harder` },
]

/** The mage who owns the book. The name is set by the caller, as text. Points are first laid out, and only spent by the button below. */
function magePage(p: Progress, wish: Progress['points']): string {
  const level = levelOf(p.xp)
  const top = level === MAX_LEVEL
  const into = p.xp - xpFor(level)
  const span = top ? 1 : xpFor(level + 1) - xpFor(level)
  const laid = wish.health + wish.mana + wish.guard
  const left = pointsLeft(p) - laid
  const base = body(NO_POWER)
  const now = body({ ...powerOf(p), health: p.points.health + wish.health, mana: p.points.mana + wish.mana, guard: p.points.guard + wish.guard })
  return `<h2></h2>
    <p class="gr-text">Level ${level}${top ? ', the highest there is' : `, ${span - into} experience to the next`}</p>
    <div class="ui-bar" role="progressbar" aria-label="Experience" aria-valuemin="0" aria-valuemax="${span}" aria-valuenow="${top ? span : into}" style="--done:${top ? 1 : into / span}"></div>
    <p class="gr-points" role="status">${left ? `<b>${left}</b> ${left === 1 ? 'point' : 'points'} to spend` : laid || top ? 'Every point is placed' : 'The next level brings a point'}</p>
    <ul class="gr-attributes">${ATTRIBUTES.map(({ key, name, now: say, adds }) => {
      const n = p.points[key] + wish[key]
      const one = Math.round((body({ ...NO_POWER, [key]: 1 })[key] - base[key]) * 10) / 10
      return `<li class="${wish[key] ? 'gr-wished' : ''}"><p>${name} <b>${say(now[key])}</b></p>
        <button type="button" class="ui-button" data-do="point ${key}" title="Adds ${adds(one)}" aria-label="${name}, ${n} of ${MAX_POINTS} points. One more adds ${adds(one)}" aria-disabled="${!left || n === MAX_POINTS}">+</button>
        <div class="ui-bar" style="--done:${n / MAX_POINTS}"></div></li>`
    }).join('')}</ul>
    <div class="gr-actions">${laid ? `<button type="button" class="ui-button main" data-do="spend">Spend ${laid} ${laid === 1 ? 'point' : 'points'}</button><button type="button" class="ui-button quiet" data-do="unwish">Take back</button>`
      : Object.values(p.points).some((n) => n > 0) ? '<button type="button" class="ui-button quiet" data-do="reset">Take all points back</button>' : ''}</div>`
}

/** What these six pages cannot deal with, in one line. */
function weakness(equipped: string[]): string {
  const pages = equipped.map(spellOf)
  if (!pages.some((s) => s.extra === 'seal' || (s.type === 'strike' && s.weight === 'quick'))) return 'Nothing here breaks a hex. Bring a quick strike.'
  if (!pages.some((s) => s.type === 'ward')) return 'No ward here. Only your guard will stop strikes.'
  return pages.length < PAGES ? `Room for ${PAGES - pages.length} more.` : ''
}

type Reading = { good: boolean; tier: Tier }

/** A patch of page to draw on. It shows the rune being drawn, takes a stroke, and lays it over the true shape. */
function createField(sound: Pick<Sound, 'slip' | 'verdict'>, onRead: (reading: Reading) => void) {
  const el = document.createElement('div')
  el.className = 'gr-field'
  let spell: Spell | null = null
  let book: Spell[] = []
  let guide = 1
  let hint = ''
  let line: Point[] = []
  let pen: number | null = null
  let timer = 0

  const part = <T extends Element>(name: string) => el.querySelector<T>(`.gr-${name}`)!

  function rest(): void {
    clearTimeout(timer)
    pen = null
    el.dataset.state = 'rest'
    part('verdict').textContent = hint
    part('line').setAttribute('d', '')
  }

  /** guide: 1 shows the rune being drawn, less leaves a fading trace, 0 leaves nothing. */
  function show(next: Spell, others: string[], strength: number, say = strength === 1 ? 'Trace it in one stroke' : strength ? 'Again, with less help' : 'Now from memory'): void {
    spell = next
    hint = say
    book = [next, ...others.filter((id) => id !== next.id).map(spellOf)]
    guide = strength
    const glyph = GLYPHS[next.id]
    const [from] = glyph
    let to = from
    for (const p of glyph) if (Math.hypot(p.x - from.x, p.y - from.y) >= 130) { to = p; break }
    const turn = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
    const d = pathOf(glyph)
    el.style.setProperty('--guide', String(guide))
    el.innerHTML = `
      <svg class="gr-paper" viewBox="-110 -110 1220 1220" role="img" aria-label="The rune of ${next.name}. Draw it here.">
        <g class="gr-true">${runePaths(next)}</g>
        ${guide === 1 ? `<path class="gr-tracer" pathLength="100" d="${d}"/>` : ''}
        ${guide ? `<g class="gr-start" transform="translate(${from.x} ${from.y})"><circle r="40"/><path transform="rotate(${turn})" d="M62 -34L112 0L62 34Z"/></g>` : ''}
        <path class="gr-line" d=""/>
      </svg><p class="gr-verdict" role="status"></p>`
    rest()
  }

  const at = (e: PointerEvent): Point => {
    const box = part('paper').getBoundingClientRect()
    const scale = 1220 / box.width
    return { x: Math.round((e.clientX - box.left) * scale - 110), y: Math.round((e.clientY - box.top) * scale - 110) }
  }

  function read(): void {
    if (!spell || pathLength(line) < 150) return rest()
    const found = recognise(line, book.map((s) => s.id))
    const mine = found?.page === 0
    const tier = found && mine ? found.tier : 'fizzle'
    const good = tier !== 'fizzle'
    if (found) sound.verdict(tier)
    else sound.slip()

    // Slide and stretch the stroke onto the true shape, so only the difference in form shows.
    const box = (points: Point[]) => {
      const xs = points.map((p) => p.x), ys = points.map((p) => p.y)
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
      return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, size: Math.hypot(x1 - x0, y1 - y0) }
    }
    const a = box(line), b = box(GLYPHS[spell.id])
    part<SVGPathElement>('line').style.transform = `translate(${b.x}px, ${b.y}px) scale(${b.size / a.size}) translate(${-a.x}px, ${-a.y}px)`
    part('verdict').textContent = WORD[tier]
    el.dataset.state = tier
    timer = window.setTimeout(() => {
      rest()
      onRead({ good, tier })
    }, good ? 1100 : 1700)
  }

  el.addEventListener('pointerdown', (e) => {
    if (pen !== null || !spell || e.button > 0) return
    // Drawing again at once cuts the verdict short, but it still counts.
    if (el.dataset.state !== 'rest') {
      const tier = el.dataset.state as Tier
      const before = spell
      rest()
      onRead({ good: tier !== 'fizzle', tier })
      if (spell !== before || !el.isConnected) return
    }
    pen = e.pointerId
    el.setPointerCapture(pen)
    line = [at(e)]
    part<SVGPathElement>('line').style.transform = ''
    el.dataset.state = 'draw'
    e.preventDefault()
  })
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pen) return
    const steps = e.getCoalescedEvents?.() ?? []
    for (const step of steps.length ? steps : [e]) line.push(at(step))
    part('line').setAttribute('d', pathOf(line))
  })
  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pen) return
    pen = null
    read()
  })
  el.addEventListener('pointercancel', (e) => { if (e.pointerId === pen) rest() })

  return { el, show, stop: () => clearTimeout(timer) }
}

/** The empty book, open on the table. The caller fills its pages and handles its buttons, named by data-do. */
function openBook(root: HTMLElement, label: string) {
  const dialog = document.createElement('dialog')
  dialog.className = 'gr'
  dialog.ariaLabel = label
  dialog.innerHTML = `${INKS}<nav class="gr-tabs"></nav><section class="gr-left"></section><section class="gr-right"></section>`
  const part = (name: string) => dialog.querySelector<HTMLElement>(`.gr-${name}`)!

  // Arrow keys go to the nearest button that way, as they would with a gamepad.
  dialog.addEventListener('keydown', (e) => {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!way) return
    e.preventDefault()
    const middle = (el: Element) => {
      const r = el.getBoundingClientRect()
      return [r.left + r.width / 2, r.top + r.height / 2]
    }
    const [x, y] = middle(document.activeElement ?? dialog)
    let best = Infinity
    let next: HTMLElement | null = null
    for (const button of dialog.querySelectorAll('button')) {
      if (button === document.activeElement || !button.offsetWidth) continue
      const [bx, by] = middle(button)
      const along = (bx - x) * way[0] + (by - y) * way[1]
      const aside = Math.abs((bx - x) * way[1]) + Math.abs((by - y) * way[0])
      if (along > 4 && along + aside * 2.5 < best) {
        best = along + aside * 2.5
        next = button
      }
    }
    next?.focus()
  })

  /** Fill parts of the book, keeping the focus on the button that had it. */
  function fill(parts: Record<string, string>): void {
    const focused = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.do : undefined
    for (const [name, html] of Object.entries(parts)) part(name).innerHTML = html
    if (focused && !dialog.contains(document.activeElement)) focus(focused)
  }
  function focus(name: string): void {
    const buttons = [...dialog.querySelectorAll('button')].filter((b) => b.offsetWidth && !b.disabled)
    ;(buttons.find((b) => b.dataset.do === name) ?? buttons.find((b) => b.matches('.main, .gr-back')) ?? buttons[0])?.focus({ preventScroll: true })
  }

  root.append(dialog)
  dialog.showModal()
  return { dialog, part, fill, focus }
}

const row = (s: Spell, name: string, label: string, current: boolean, kind = '', after = '') =>
  `<li><button type="button" class="gr-row ${kind}" data-do="${name}" aria-current="${current}" aria-label="${label}">${signs(s)}<span>${s.name}</span>${after}</button></li>`

/** The six spells for the next duel. swap: pressing one trades it for this spell. */
function six(equipped: string[], chosen: string | null, swap: Spell | null): string {
  const slots = Array.from({ length: PAGES }, (_, i) => {
    const s = equipped[i] ? spellOf(equipped[i]) : null
    return s ? row(s, `slot ${i}`, swap ? `Swap ${s.name} for ${swap.name}` : `${i + 1}: ${s.name}, ${typeName(s)}`, s.id === chosen, 'gr-ready') : '<li class="gr-row gr-far">Empty</li>'
  }).join('')
  return `<div class="gr-six"><p class="gr-dim" role="status">${swap ? `Replace with ${swap.name}` : 'In your next duel'}</p><ol>${slots}</ol>
    ${swap ? '<button type="button" class="ui-button quiet" data-do="swap">Keep these six</button>' : `<p class="gr-dim">${weakness(equipped)}</p>`}</div>`
}

export function createGrimoire(root: HTMLElement, sound: Pick<Sound, 'press' | 'learned' | 'slip' | 'verdict'>): GrimoireBook {
  return {
    browse(progress) {
      return new Promise((resolve) => {
        const { dialog, part, fill, focus } = openBook(root, 'Your grimoire')
        const none = { health: 0, mana: 0, guard: 0 }
        let chosen = spellOf(progress.equipped[0])
        let swapping = false
        let onMage = false
        let wish = { ...none }
        let guide = 1
        const field = createField(sound, ({ good }) => {
          const known = good && guide === 0
          guide = good && !known ? guide - 0.5 : 1
          field.show(chosen, progress.equipped, guide, known ? 'You know it by heart' : undefined)
        })
        const current = () => {
          const place = progress.equipped.indexOf(chosen.id)
          return onMage ? 'mage' : place < 0 ? `spell ${chosen.id}` : `slot ${place}`
        }

        const tabs = () => {
          const left = pointsLeft(progress)
          fill({
            tabs: `<button type="button" class="ui-button quiet" data-do="spells" aria-current="${!onMage}">Spells</button>
              <button type="button" class="ui-button quiet" data-do="mage" aria-current="${onMage}">Your mage${left > 0 ? ` <b>${left}<span class="sr-only"> ${left === 1 ? 'point' : 'points'} to spend</span></b>` : ''}</button>
              <button type="button" class="ui-button quiet gr-close" data-do="close">Close</button>`,
          })
        }
        const list = () => {
          // Where only one thing has room, the six come forward for this.
          dialog.toggleAttribute('data-swapping', swapping)
          const others = SPELLS.filter((s) => !progress.equipped.includes(s.id))
          const known = others.filter((s) => progress.known.includes(s.id)), missing = others.filter((s) => !known.includes(s))
          const top = part('left').querySelector('.gr-others')?.scrollTop ?? 0
          fill({
            left: `<h1 class="sr-only">Grimoire</h1>${six(progress.equipped, chosen.id, swapping ? chosen : null)}
              <ul class="gr-others">${known.map((s) => row(s, `spell ${s.id}`, `${s.name}, ${typeName(s)}`, s === chosen)).join('')}
              ${missing.map((s) => row(s, `spell ${s.id}`, `${s.name}, missing. ${holder(progress, s).how}`, s === chosen, 'gr-far', `<small>${holder(progress, s).name}</small>`)).join('')}</ul>`,
          })
          part('others').scrollTop = top
        }
        const actions = () => {
          const place = progress.equipped.indexOf(chosen.id)
          const button = (name: string, text: string, off = false, kind = 'quiet') => `<button type="button" class="ui-button ${kind}" data-do="${name}"${off ? ' disabled' : ''}>${text}</button>`
          fill({
            actions: swapping ? ''
              : place < 0 ? button('equip', 'Bring to the duel', false, 'main')
              : button('drop', 'Leave behind', progress.equipped.length === 1) + button('earlier', 'Move up', place === 0) + button('later', 'Move down', place === progress.equipped.length - 1),
          })
        }
        const page = () => {
          const back = '<button type="button" class="ui-button quiet gr-back" data-do="back">Back</button>'
          if (!progress.known.includes(chosen.id)) return fill({ right: `${back}<div class="gr-patch gr-far">${rune(chosen)}</div><div class="gr-side">${about(chosen)}<p>${holder(progress, chosen).how}</p></div>` })
          guide = 1
          fill({ right: `${back}<div class="gr-patch"></div><div class="gr-side">${about(chosen)}<div class="gr-numbers"></div><div class="gr-grow"></div><div class="gr-actions"></div></div>` })
          part('patch').append(field.el)
          field.show(chosen, progress.equipped, guide)
          numbers()
          actions()
        }
        const numbers = () => fill({ numbers: facts(chosen, levelIn(progress, chosen)), grow: upgrade(progress, chosen) })
        const mage = () => {
          fill({ left: '', right: magePage(progress, wish) })
          // The name is text, never markup.
          part('right').querySelector('h2')!.textContent = progress.name || 'Your mage'
        }
        const laidOut = () => ({ health: progress.points.health + wish.health, mana: progress.points.mana + wish.mana, guard: progress.points.guard + wish.guard })
        const change = () => {
          saveProgress(progress)
          tabs()
          if (onMage) return mage()
          list()
          numbers()
          actions()
          if (!dialog.contains(document.activeElement) || document.activeElement === dialog) focus(current())
        }
        const move = (by: number) => {
          const { equipped } = progress
          const from = equipped.indexOf(chosen.id)
          ;[equipped[from], equipped[from + by]] = [equipped[from + by], equipped[from]]
          change()
        }
        const choose = (id: string) => {
          chosen = spellOf(id)
          swapping = false
          open(false, 'right')
          // On one page at a time, the list it was chosen from is now out of sight.
          if (!part('left').offsetWidth) focus('back')
        }
        const open = (you: boolean, side: 'left' | 'right') => {
          onMage = you
          wish = { ...none }
          dialog.dataset.view = you ? 'mage' : 'spells'
          dialog.dataset.page = side
          tabs()
          if (you) return mage()
          list()
          page()
        }

        dialog.addEventListener('click', (e) => {
          const [what, which] = (e.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do?.split(' ') ?? []
          if (what === 'close') dialog.close()
          else if (what === 'back') {
            dialog.dataset.page = 'left'
            focus(current())
          } else if (what === 'spell') choose(which)
          else if (what === 'mage' || what === 'spells') {
            swapping = false
            open(what === 'mage', 'left')
          } else if (what === 'point') {
            const key = which as Attribute
            if (pointsLeft(progress) > wish.health + wish.mana + wish.guard && laidOut()[key] < MAX_POINTS) {
              wish[key]++
              mage()
            }
          } else if (what === 'unwish') {
            wish = { ...none }
            mage()
            focus('point health')
          } else if (what === 'spend') {
            progress.points = laidOut()
            wish = { ...none }
            change()
            focus('point health')
          } else if (what === 'reset') {
            progress.points = { ...none }
            change()
            focus('point health')
          } else if (what === 'upgrade') {
            const cost = upgradeCost(levelIn(progress, chosen))
            if (cost === null || progress.ink < cost) return
            progress.ink -= cost
            progress.spells[chosen.id] = levelIn(progress, chosen) + 1
            change()
            if (!canUpgrade(progress, chosen.id)) focus(current())
          }
          else if (what === 'slot' && !swapping) choose(progress.equipped[Number(which)])
          else if (what === 'slot') {
            progress.equipped[Number(which)] = chosen.id
            swapping = false
            change()
          } else if (what === 'swap' || (what === 'equip' && progress.equipped.length === PAGES)) {
            swapping = !swapping
            list()
            actions()
            focus(swapping ? 'slot 0' : 'equip')
          } else if (what === 'equip') {
            progress.equipped.push(chosen.id)
            change()
          } else if (what === 'drop') {
            progress.equipped.splice(progress.equipped.indexOf(chosen.id), 1)
            change()
          } else if (what === 'earlier') move(-1)
          else if (what === 'later') move(1)
        })
        dialog.addEventListener('close', () => {
          field.stop()
          dialog.remove()
          resolve()
        })

        dialog.dataset.stage = 'browse'
        open(false, 'left')
        focus(current())
      })
    },

    learn(progress, offered) {
      if (!offered.length) return Promise.resolve()
      return new Promise((resolve) => {
        const { dialog, part, fill, focus } = openBook(root, 'A page for your grimoire')
        let spell = offered[0]
        let lessons = 0
        let mastered = false
        const field = createField(sound, ({ good }) => {
          // A slip brings the guide back a step, never a lesson already earned.
          if (good) lessons++
          if (lessons === LESSONS) bound(true)
          else lesson(good ? 1 - lessons / (LESSONS - 1) : 1)
        })

        const lesson = (guide: number) => {
          fill({
            seals: `${Array.from({ length: LESSONS }, (_, i) => `<i class="${i < lessons ? 'gr-sealed' : ''}"></i>`).join('')}
              <span class="sr-only">${lessons} of ${LESSONS} drawn</span>`,
          })
          field.show(spell, progress.equipped, guide)
        }

        const practise = () => {
          dialog.dataset.stage = 'practise'
          fill({
            right: `<div class="gr-patch"></div><div class="gr-side"><p class="gr-seals" role="status"></p>${about(spell)}${facts(spell, levelIn(progress, spell))}
              <div class="gr-actions"><button type="button" class="ui-button quiet" data-do="skip">Practise later</button></div></div>`,
          })
          part('patch').append(field.el)
          lesson(1)
          focus('skip')
        }

        const bound = (drawn: boolean) => {
          dialog.dataset.stage = 'bound'
          field.stop()
          if (drawn) {
            mastered = true
            sound.learned()
          }
          const swap = progress.equipped.includes(spell.id) ? null : spell
          fill({
            right: `<div class="gr-patch">${rune(spell)}</div><div class="gr-side"><h2>${spell.name}</h2>
              <p class="gr-text" role="status">${mastered ? 'It is yours now.' : 'Practise it in your grimoire any time.'}</p>
              ${swap ? six(progress.equipped, null, swap) : '<div class="gr-actions"><button type="button" class="ui-button main" data-do="done">Continue</button></div>'}</div>`,
          })
          focus(swap ? 'swap' : 'done')
        }

        dialog.addEventListener('click', (e) => {
          const [what, which] = (e.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do?.split(' ') ?? []
          if (what === 'take' && dialog.dataset.stage === 'choose') {
            spell = spellOf(which)
            // Saved at once, so closing the tab during the lesson never loses the page.
            progress.known.push(spell.id)
            if (progress.equipped.length < PAGES) progress.equipped.push(spell.id)
            saveProgress(progress)
            practise()
          } else if (what === 'skip') bound(false)
          else if (what === 'slot' && !progress.equipped.includes(spell.id)) {
            progress.equipped[Number(which)] = spell.id
            saveProgress(progress)
            bound(false)
          } else if (what === 'done' || what === 'swap') dialog.close()
        })
        dialog.addEventListener('cancel', (e) => {
          if (dialog.dataset.stage === 'bound') return
          e.preventDefault()
          if (dialog.dataset.stage === 'practise') bound(false)
        })
        dialog.addEventListener('close', () => {
          // Browsers let a second Escape through. The reward is not lost to it.
          if (dialog.dataset.stage === 'choose') return dialog.showModal()
          field.stop()
          dialog.remove()
          resolve()
        })

        dialog.dataset.stage = 'choose'
        fill({
          right: `<h1>Take one page</h1><div class="gr-torn">${offered.map((s) => `
            <button type="button" class="gr-sheet" data-do="take ${s.id}">${rune(s)}<b>${s.name}</b><span>${signs(s)}${typeName(s)}</span><span>${s.text}</span></button>`).join('')}</div>`,
        })
        focus(`take ${offered[0].id}`)
      })
    },
  }
}
