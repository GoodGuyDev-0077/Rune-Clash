// The story around the duels: the chapter map, the dialogue, and the prompts over the very first duel.
import type { Fight, FightEvent } from '../rules/fight.ts'
import { BATTLES, type Battle } from '../rules/ladder.ts'
import { GLYPHS } from '../rules/rune.ts'
import { RATE, spellOf } from '../rules/spells.ts'
import { CHAPTERS, SPEAKERS } from '../story.ts'
import type { Line, Progress, StoryScreens } from '../types.ts'
import { CHECK, ELEMENT_ICON, LOCK, TWIST_ICON, TYPE_ICON } from './icons.ts'
import { bust, TWISTS } from './screens.ts'
import './story.css' // after the one of the screens, which it adds to

/** The path through each chapter is a rune, and winning draws it. */
const RUNES = ['ember', 'stone-wall', 'gust-blade', 'ember-volley', 'whirlwind', 'ice-lance', 'thunderhead', 'wisp', 'steam-veil', 'maelstrom']
/** Letters a second. An echo is slower. */
const PACE = 60
const ECHO_PACE = 32
/** Milliseconds in which a new screen takes no clicks: they were meant for the one before. */
const SETTLE = 300
/** Seconds the lesson's last prompt stays. */
const READING = 10
/** Strikes to try a prompt on, before the lesson goes on without it. */
const TRIES = 5

const icon = (path: string, cls = '') => `<svg class="st-icon ${cls}" viewBox="0 0 64 64" aria-hidden="true"><path fill-rule="evenodd" d="${path}"/></svg>`
const line = (points: { x: number; y: number }[]) => `M${points.map((p) => `${p.x} ${p.y}`).join('L')}`

/** The furthest battle that can be fought, or the last one when all are won. */
const furthest = (won: number) => Math.min(won, BATTLES.length - 1)
const foesOf = (battle: Battle) => [...new Set(battle.foes.map((f) => f.name))].join(' and ')

type Lesson = 'draw' | 'block' | 'parry' | 'read' | 'over'
/** Follows the first duel. It returns what to try now, and what went wrong with the last try. */
export function createCoach(): (fight: Fight, events: FightEvent[]) => { step: Lesson; miss: 'late' | 'early' | 'hex' | null } {
  let step: Lesson = 'draw'
  let miss: 'late' | 'early' | 'hex' | null = null
  let since = 0
  let tries = 0
  return (fight, events) => {
    const go = (to: Lesson) => {
      step = to
      miss = null
      since = fight.tick
      tries = 0
    }
    for (const e of events) {
      if (step === 'draw' && e.type === 'windup' && e.side === 0) go('block')
      else if (step !== 'block' && step !== 'parry') continue
      else if (e.type === 'parry' && e.side === 0) go('read')
      else if (e.type === 'guarded' && e.side === 0) {
        if (step === 'block') go('parry')
        else {
          miss = 'early'
          tries++
        }
      } else if (e.type === 'hit' && e.side === 0) {
        miss = spellOf(e.shot.spell).type === 'hex' ? 'hex' : 'late'
        if (miss === 'late') tries++
      }
      if (tries >= TRIES) go(step === 'block' ? 'parry' : 'read')
    }
    if (fight.outcome !== null || (step === 'read' && fight.tick - since > READING * RATE)) go('over')
    return { step, miss }
  }
}

export function createStory(root: HTMLElement): StoryScreens {
  const still = matchMedia('(prefers-reduced-motion: reduce)')

  /** A full screen over the scene. Clicks and held keys that began on the screen before don't count. */
  function screen(cls: string, label: string, html: string): HTMLElement {
    const el = document.createElement('section')
    el.className = cls
    el.setAttribute('aria-label', label)
    el.innerHTML = html
    el.tabIndex = -1 // a click beside the buttons leaves the keyboard here
    const from = performance.now()
    el.addEventListener('click', (e) => { if (performance.now() - from < SETTLE) e.stopImmediatePropagation() }, true)
    el.addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault() }, true)
    root.append(el)
    return el
  }

  function map({ won, hard: beaten }: Progress): Promise<{ battle: Battle; hard: boolean } | null> {
    const over = won >= BATTLES.length
    const left = BATTLES.findIndex((b) => !beaten.includes(b.id))
    let hard = over && left >= 0
    let picked = hard ? left : furthest(won)

    const el = screen('rc-screen st-map', 'The story', `
      <header>
        <button type="button" class="st-back" aria-label="Back to the title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3L6 12L15 21"/></svg></button>
        <h1>The ninth apprentice</h1>
        ${over ? `<fieldset class="rc-choice" aria-label="Difficulty">${['Normal', 'Hard'].map((word, i) =>
          `<label><input type="radio" name="st-hard" value="${i || ''}" ${hard === !!i ? 'checked' : ''}><span>${word}</span></label>`).join('')}</fieldset>` : ''}
        <p></p>
      </header>
      <div class="st-scroll" tabindex="-1"><svg class="st-path" aria-hidden="true"></svg><ol></ol></div>
      <div class="st-side">
        <div class="st-face"></div>
        <div class="st-about" aria-live="polite"><h2></h2><p class="st-line"></p><p class="st-rule"></p></div>
        <button type="button" class="rc-button rc-main st-fight"></button>
      </div>`)
    const find = <T extends Element = HTMLElement>(s: string) => el.querySelector<T>(s)!
    const scroll = find('.st-scroll'), svg = find('.st-path'), fight = find('.st-fight')
    const steps = () => [...el.querySelectorAll<HTMLElement>('.st-step')]

    function fill(): void {
      find('header p').textContent = `${hard ? beaten.length : won} of ${BATTLES.length} won`
      find('ol').replaceChildren(...CHAPTERS.map(({ title, learned }, chapter) => {
        const battles = BATTLES.filter((b) => b.chapter === chapter)
        const first = BATTLES.indexOf(battles[0])
        const known = first <= won
        const li = document.createElement('li')
        li.className = `st-chapter ${known ? '' : 'st-unknown'}`
        li.innerHTML = `<div class="st-title"><b>${chapter || ''}</b><h2></h2><p></p></div><ol></ol>`
        li.querySelector('h2')!.textContent = known ? title : `Chapter ${chapter}, locked`
        li.querySelector('h2')!.classList.toggle('sr-only', !known)
        li.querySelector('p')!.textContent = won >= first + battles.length ? learned : ''
        li.querySelector('ol')!.append(...battles.map((battle, i) => {
          const at = first + i
          const big = i === battles.length - 1
          const next = hard ? at === left : at === won
          const open = at <= won
          const state = beaten.includes(battle.id) ? 'hard' : next ? 'next' : !open ? 'locked' : hard ? 'open' : 'won'
          const [foe] = battle.foes
          const face = !known ? (big ? bust({ id: foe.mage }, true) : '') : battle.kind === 'trial' ? `<i>${icon(TWIST_ICON[battle.twist!])}</i>` : bust({ id: foe.mage }, false, foe.echo)
          const badge = { hard: icon(ELEMENT_ICON.fire), won: icon(CHECK), locked: icon(LOCK), next: 'Next', open: '' }[state]
          const step = document.createElement(open ? 'button' : 'span')
          step.className = `st-step st-${state} ${big ? 'st-big' : ''} ${battle.kind === 'trial' && known ? 'st-trial' : ''}`
          step.dataset.at = String(at)
          step.innerHTML = `${face}${badge && `<em aria-hidden="true">${badge}</em>`}`
          const word = { hard: 'won on Hard', won: 'won', locked: 'locked', next: 'next', open: 'not won on Hard yet' }[state]
          if (open) step.setAttribute('aria-label', `${foesOf(battle)}, ${word}`)
          else step.insertAdjacentHTML('beforeend', '<span class="sr-only">Locked</span>')
          const item = document.createElement('li')
          item.append(step)
          return item
        }))
        return li
      }))
      layout()
      pick(picked)
    }

    /** Lays the runes below each other, and the steps along them. */
    function layout(): void {
      const width = scroll.clientWidth
      const beside = width >= 520
      const size = beside ? Math.min(320, width * 0.42) : Math.min(270, width - 100)
      const all = steps()
      let y = beside ? 40 : 0
      let end: { x: number; y: number } | null = null
      const links: string[] = [], under: string[] = [], over: string[] = []
      const probe = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      ;[...el.querySelectorAll<HTMLElement>('.st-chapter')].forEach((chapter, i) => {
        const title = chapter.querySelector<HTMLElement>('.st-title')!
        const x = beside ? Math.min(540, width - size - 70) : (width - size) / 2
        title.style.top = `${y}px`
        title.style.width = `${beside ? x - 90 : width - 32}px`
        const top = beside ? y : y + title.offsetHeight + 34
        const glyph = GLYPHS[RUNES[i]].map((p) => ({ x: x + (p.x / 1000) * size, y: top + (p.y / 1000) * size }))
        const d = line(glyph)
        probe.setAttribute('d', d)
        const long = probe.getTotalLength()
        const mine = all.filter((s) => BATTLES[Number(s.dataset.at)].chapter === i)
        const first = Number(mine[0].dataset.at)
        const spots = mine.map((step, n) => {
          const spot = probe.getPointAtLength(mine.length === 1 ? long : (long * n) / (mine.length - 1))
          step.style.left = `${spot.x}px`
          step.style.top = `${spot.y}px`
          return spot
        })
        if (end) {
          const [to] = i ? spots : glyph
          const link = `M${end.x} ${end.y}C${end.x} ${end.y + 90} ${to.x} ${to.y - 90} ${to.x} ${to.y}`
          links.push(`<path class="st-link ${won >= first ? 'st-lit' : ''}" d="${link}"/>`)
        }
        under.push(`<path class="st-ink" d="${d}"/><path class="st-groove" d="${d}"/>`)
        const lit = mine.length === 1 ? Number(won > first) : Math.min(1, (won - first) / (mine.length - 1))
        if (lit > 0) over.push(...['st-glow', 'st-lit', 'st-core'].map((cls) => `<path class="${cls}" pathLength="1" stroke-dasharray="${lit} 2" d="${d}"/>`))
        end = spots.at(-1)!
        y = Math.max(top + size, y + title.offsetHeight) + (beside ? 70 : 64)
      })
      svg.innerHTML = [...links, ...under, ...over].join('')
      svg.setAttribute('width', String(width))
      svg.setAttribute('height', String(y))
      find('ol').style.height = `${y}px`
      center()
    }
    const center = (smooth = false) => el.querySelector(`[data-at="${picked}"]`)?.scrollIntoView({ block: 'center', behavior: smooth && !still.matches ? 'smooth' : 'instant' })

    function pick(at: number): void {
      picked = at
      const battle = BATTLES[at]
      for (const step of steps()) {
        const mine = step.dataset.at === String(at)
        step.toggleAttribute('aria-current', mine)
        if (step instanceof HTMLButtonElement) step.tabIndex = mine ? 0 : -1
      }
      find('.st-face').innerHTML = battle.foes.map((f) => bust({ id: f.mage }, false, f.echo)).join('')
      find('.st-about h2').textContent = foesOf(battle)
      find('.st-line').textContent = battle.line
      const rule = find('.st-rule')
      rule.hidden = !battle.twist
      rule.innerHTML = battle.twist ? icon(TWIST_ICON[battle.twist]) : ''
      if (battle.twist) rule.append(TWISTS[battle.twist])
      fight.textContent = hard ? 'Fight on Hard' : at < won ? 'Fight again' : 'Fight'
    }

    fill()
    fight.focus({ preventScroll: true })
    const watch = new ResizeObserver(layout)
    watch.observe(scroll)

    return new Promise((resolve) => {
      const close = (chosen: { battle: Battle; hard: boolean } | null) => {
        watch.disconnect()
        el.remove()
        resolve(chosen)
      }
      el.addEventListener('change', () => {
        hard = !!find<HTMLInputElement>('[name="st-hard"]:checked').value
        if (hard && left >= 0) picked = left
        fill()
      })
      el.addEventListener('click', ({ target }) => {
        const step = (target as Element).closest<HTMLElement>('button.st-step')
        if ((target as Element).closest('.st-back')) close(null)
        else if ((target as Element).closest('.st-fight') || step?.hasAttribute('aria-current')) close({ battle: BATTLES[picked], hard })
        else if (step) {
          pick(Number(step.dataset.at))
          center(true)
        }
      })
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.repeat) {
          e.preventDefault()
          return close(null)
        }
        const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
        if (!by || e.target instanceof HTMLInputElement) return
        e.preventDefault()
        pick(Math.max(0, Math.min(furthest(won), picked + by)))
        steps()[picked].focus({ preventScroll: true })
        center(true)
      })
    })
  }

  async function talk(lines: Line[], speaking: (who: string) => void): Promise<void> {
    const el = screen('st-talk', 'Dialogue', `
      <button type="button" class="st-skip">Skip</button>
      <button type="button" class="st-box" aria-label="Next">
        <b class="st-name"></b><span class="st-words"><span></span><span class="st-rest"></span></span>
        <svg class="st-more" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7H21L12 19Z"/></svg>
      </button>
      <p class="sr-only" role="status"></p>`)
    const [skip, box] = el.querySelectorAll('button')
    const [said, rest] = el.querySelectorAll('.st-words span')
    let skipped = false
    let press = () => {}
    const pressed = () => new Promise<void>((done) => { press = done })
    el.addEventListener('mousedown', (e) => e.preventDefault()) // keeps the keyboard's focus where it is
    el.addEventListener('click', (e) => {
      if (skip.contains(e.target as Node)) skipped = true
      press()
    })
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.repeat) return
      e.preventDefault()
      skipped = true
      press()
    })
    box.focus({ preventScroll: true })

    for (const { who, text } of lines) {
      speaking(who)
      const name = SPEAKERS[who] ?? ''
      box.className = `st-box st-${{ '': 'teller', you: 'you', echo: 'echo', page: 'page' }[who] ?? 'mage'}`
      box.querySelector('.st-name')!.textContent = name
      el.querySelector('[role]')!.textContent = name ? `${name}: ${text}` : text
      const from = performance.now()
      let frame = 0
      let done = false
      // The rest of the line is there but unseen, so no word jumps to the next row while it is written.
      const show = (letters: number) => {
        done = letters >= text.length
        said.textContent = text.slice(0, letters)
        rest.textContent = text.slice(letters)
        box.classList.toggle('st-done', done)
      }
      const write = () => {
        show(Math.ceil(((performance.now() - from) / 1000) * (who === 'echo' ? ECHO_PACE : PACE)))
        if (!done) frame = requestAnimationFrame(write)
      }
      if (still.matches) show(text.length)
      else write()
      await pressed()
      cancelAnimationFrame(frame)
      if (!done && !skipped) {
        show(text.length)
        await pressed()
      }
      if (skipped) break
    }
    el.remove()
  }

  function lesson(): ReturnType<StoryScreens['lesson']> {
    const el = document.createElement('div')
    el.className = 'st-lesson'
    el.innerHTML = '<svg class="st-guide" viewBox="0 0 1000 1000" aria-hidden="true"></svg><div class="st-prompt" role="status"><strong></strong><span></span></div>'
    const guide = el.querySelector('.st-guide')!
    const [title, hint] = el.querySelectorAll('.st-prompt > *')
    const coach = createCoach()
    let shown = ''

    function draw(page: string): string {
      const d = line(GLYPHS[page])
      const [{ x, y }] = GLYPHS[page]
      return `<path class="st-shape" d="${d}"/><path class="st-trace" pathLength="100" d="${d}"/><circle cx="${x}" cy="${y}" r="42"/>`
    }
    /** The guard has another name on a screen that is touched. */
    const guard = () => (root.querySelector('.hands.touch') ? `<i class="st-key" role="img" aria-label="the shield button">${icon(TYPE_ICON.ward)}</i>` : '<kbd class="st-key">Space</kbd>')
    const PROMPTS = {
      draw: () => ['Draw this rune', 'One stroke, anywhere on the screen.'],
      block: () => [`Hold ${guard()} to block`, 'Raise it before her spell lands.'],
      parry: () => [`Tap ${guard()} just before it lands`, 'Her own spell flies back at her.'],
      read: () => ['Read the mark over her head', `<i>${icon(TYPE_ICON.strike)}Block it</i><i>${icon(TYPE_ICON.hex)}Strike first</i><i>${icon(TYPE_ICON.ward)}Use a hex</i>`],
    }
    const MISSES = { late: 'Too late. A little sooner.', early: 'Good block. Now tap a little later.', hex: 'That was a hex. It slips past any guard.' }

    function see(fight: Fight, events: FightEvent[]): void {
      const { step, miss } = coach(fight, events)
      const now = `${step} ${miss}`
      if (now === shown) return
      const fresh = !shown.startsWith(step)
      shown = now
      if (step === 'over') return end()
      if (!el.isConnected) root.append(el)
      const [what, why] = PROMPTS[step]()
      const { book } = fight.fighters[0]
      if (fresh) {
        guide.innerHTML = step === 'draw' ? draw(book.includes('ember') ? 'ember' : book[0]) : ''
        title.innerHTML = what
      }
      hint.innerHTML = miss ? MISSES[miss] : why
      root.classList.toggle('st-guarding', step === 'block' || step === 'parry')
      el.classList.remove('st-new')
      void el.offsetWidth // starts the entrance again
      el.classList.add('st-new')
    }
    function end(): void {
      root.classList.remove('st-guarding')
      el.remove()
    }
    return { see, end }
  }

  return { map, talk, lesson }
}
