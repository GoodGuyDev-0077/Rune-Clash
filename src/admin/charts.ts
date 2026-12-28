// Two charts: columns by day, and a line over time. Pointer, finger and arrow keys read off a value; the table next to them holds all of it.
import { h, whole, type Children } from './dom.ts'
import { axisTop } from './logic.ts'

export type Series = { name: string; color: string; values: number[] }

/** Follows the pointer and the arrow keys over count places. show gets the place, or null when nobody looks. */
function reader(plot: HTMLElement, count: number, placeAt: (x: number) => number, show: (at: number | null) => void): void {
  let at: number | null = null
  const move = (to: number | null) => show(at = to === null ? null : Math.min(count - 1, Math.max(0, to)))
  const follow = (event: PointerEvent) => {
    const box = plot.getBoundingClientRect()
    move(placeAt((event.clientX - box.left) / box.width))
  }
  plot.addEventListener('pointermove', follow)
  plot.addEventListener('pointerdown', follow)
  plot.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') move(null) })
  plot.addEventListener('focus', () => { if (at === null && plot.matches(':focus-visible')) move(count - 1) })
  plot.addEventListener('blur', () => move(null))
  plot.addEventListener('keydown', (event) => {
    const to = { ArrowLeft: (at ?? count) - 1, ArrowRight: (at ?? -1) + 1, Home: 0, End: count - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    move(to)
  })
}

/** The box that says what is under the pointer. It keeps to the plot's inside. */
function tip(): { node: HTMLElement; at(share: number | null, content?: Children): void } {
  const node = h('div', { class: 'tip', role: 'status', hidden: true })
  return {
    node,
    at(share, content) {
      node.hidden = share === null
      if (share === null) return
      node.replaceChildren(...h('div', {}, content).childNodes)
      node.style.left = `${share * 100}%`
      node.style.transform = `translateX(${-share * 100}%)`
    },
  }
}

const grid = (from: number, to: number, text: (n: number) => string) => [1, 0.5, 0].map((part) =>
  h('i', { class: 'line', style: `bottom:${part * 100}%` }, h('b', {}, text(from + (to - from) * part))))

/** One column a day. Several series stand on top of each other, the first at the bottom. */
export function columns(title: string, days: string[], series: Series[], note?: string): HTMLElement {
  const sums = days.map((_, i) => series.reduce((sum, s) => sum + s.values[i], 0))
  const top = axisTop(Math.max(...sums))
  const bars = days.map((_, i) => h('div', { class: 'day' }, h('div', { class: 'stack', style: `height:${(sums[i] / top) * 100}%` },
    series.filter((s) => s.values[i]).map((s) => h('i', { style: `flex-grow:${s.values[i]};background:${s.color}` })).reverse())))
  const label = tip()
  const plot = h('div', { class: 'plot', tabindex: 0, role: 'group', 'aria-label': `${title}, by day. Arrow keys read off a day.` }, grid(0, top, whole), h('div', { class: 'days' }, bars), label.node)
  reader(plot, days.length, (x) => Math.floor(x * days.length), (at) => {
    bars.forEach((bar, i) => bar.classList.toggle('on', i === at))
    label.at(at === null ? null : (at + 0.5) / days.length, at === null ? null : [
      h('span', {}, days[at]),
      series.map((s) => h('span', {}, h('i', { style: `background:${s.color}` }), h('strong', {}, s.values[at]), ` ${s.name}`)),
    ].flat())
  })
  const middle = Math.floor((days.length - 1) / 2)
  return h('figure', { class: 'chart' },
    h('figcaption', {}, h('h3', {}, title), note && h('p', {}, note), series.length > 1 && h('ul', { class: 'legend' }, series.map((s) => h('li', {}, h('i', { style: `background:${s.color}` }), s.name)))),
    plot, h('div', { class: 'ends' }, [0, middle, days.length - 1].map((i) => h('span', {}, days[i]))))
}

const SVG = 'http://www.w3.org/2000/svg'
/** One value over time. at: milliseconds, oldest first. */
export function line(title: string, points: { at: number; value: number }[], label: (at: number) => string): HTMLElement {
  const values = points.map((p) => p.value)
  const from = Math.floor(Math.min(...values) / 100) * 100
  let to = Math.ceil(Math.max(...values) / 100) * 100
  if (to === from) to += 100
  const start = points[0].at, span = points.at(-1)!.at - start || 1
  const x = (at: number) => (at - start) / span, y = (value: number) => (value - from) / (to - from)
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'polyline')
  path.setAttribute('points', points.map((p) => `${x(p.at) * 100},${100 - y(p.value) * 100}`).join(' '))
  svg.append(path)
  const dot = h('i', { class: 'dot' }), box = tip()
  const mark = (at: number) => { dot.style.left = `${x(points[at].at) * 100}%`; dot.style.bottom = `${y(points[at].value) * 100}%` }
  mark(points.length - 1)
  const plot = h('div', { class: 'plot', tabindex: 0, role: 'group', 'aria-label': `${title}. Arrow keys read off a value.` }, grid(from, to, String), svg, dot, box.node)
  reader(plot, points.length, (share) => points.reduce((best, p, i) => (Math.abs(x(p.at) - share) < Math.abs(x(points[best].at) - share) ? i : best), 0), (at) => {
    mark(at ?? points.length - 1)
    box.at(at === null ? null : x(points[at].at), at === null ? null : [h('span', {}, label(points[at].at)), h('span', {}, h('strong', {}, String(points[at].value)))])
  })
  return h('figure', { class: 'chart' }, h('figcaption', {}, h('h2', {}, title)), plot, h('div', { class: 'ends' }, [start, points.at(-1)!.at].map((at) => h('span', {}, label(at)))))
}
