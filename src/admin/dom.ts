// Builds the page. Text from the server only ever becomes a text node or an attribute, so nothing in it can run.
type Child = Node | string | number | null | false | undefined
export type Children = Child | Child[]

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Children[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue
    if (typeof value === 'function') node.addEventListener(key.slice(2), value as EventListener)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false).map((c) => (typeof c === 'number' ? whole(c) : c as Node | string)))
  return node
}

export const whole = (n: number): string => n.toLocaleString('en')
/** Halves and tenths only where they say something. */
export const tenth = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 1 })
export const plural = (n: number, one: string, many = `${one}s`): string => `${whole(n)} ${n === 1 ? one : many}`
export const clockTime = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

const MOMENT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const UTC_DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
export const moment = (iso: string | number): string => MOMENT.format(new Date(iso))
/** A day of the statistics, which are counted in UTC. */
export const utcDay = (day: string): string => UTC_DAY.format(new Date(day))
export const when = (iso: string): HTMLElement => h('time', { datetime: iso }, moment(iso))
export const onDay = (iso: string): HTMLElement => h('time', { datetime: iso, title: moment(iso) }, DAY.format(new Date(iso)))
export function ago(iso: string): HTMLElement {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
  const text = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : `${plural(Math.floor(minutes / 1440), 'day')} ago`
  return h('time', { datetime: iso, title: moment(iso) }, text)
}

/** main: names the row, and stays in sight when the table scrolls sideways. */
export type Column<T> = { head: string; num?: boolean; main?: boolean; cell: (row: T) => Children }

/** open: where a click on the row leads. The row also holds a link to it, for the keyboard. */
export function table<T>(name: string, columns: Column<T>[], rows: T[], { empty = 'Nothing here.', open, tone }: { empty?: string; open?: (row: T) => string; tone?: (row: T) => string | false } = {}): HTMLElement {
  if (!rows.length) return h('p', { class: 'empty' }, empty)
  const of = (c: Column<T>) => [c.num && 'num', c.main && 'main'].filter(Boolean).join(' ') || null
  return h('div', { class: 'scroll', role: 'region', 'aria-label': name, tabindex: 0 }, h('table', {},
    h('caption', { class: 'sr-only' }, name),
    h('thead', {}, h('tr', {}, columns.map((c) => h('th', { scope: 'col', class: of(c) }, c.head)))),
    h('tbody', {}, rows.map((row) => h('tr', {
      class: [open && 'opens', tone?.(row)].filter(Boolean).join(' ') || null,
      onclick: open && ((event: MouseEvent) => { if (!(event.target as Element).closest('a') && !getSelection()?.toString()) location.hash = open(row) }),
    }, columns.map((c) => h(c.main ? 'th' : 'td', { scope: c.main && 'row', class: of(c) }, c.cell(row)))))),
  ))
}

/** A player's name, which opens them. Bots and deleted players have no id. */
export const playerLink = ({ id, name }: { id: number | null; name: string }): HTMLElement =>
  id === null ? h('span', {}, name || 'Nobody') : h('a', { href: `#players/${id}` }, name || `Player ${id}`)

/** go: shows another page, from 0. */
export function pager(page: number, total: number, go: (page: number) => void, size = 50): HTMLElement | null {
  const pages = Math.ceil(total / size)
  if (pages < 2 && page === 0) return null
  return h('nav', { class: 'pager', 'aria-label': 'Pages' },
    h('button', { type: 'button', disabled: page === 0, onclick: () => go(page - 1) }, 'Previous'),
    h('span', {}, `Page ${whole(page + 1)} of ${whole(Math.max(1, pages))}`),
    h('button', { type: 'button', disabled: page + 1 >= pages, onclick: () => go(page + 1) }, 'Next'))
}

export function select(label: string, options: Record<string, string>, value: string, change: (value: string) => void): HTMLElement {
  const list = h('select', { onchange: () => change(list.value) }, Object.entries(options).map(([key, text]) => h('option', { value: key }, text)))
  list.value = Object.hasOwn(options, value) ? value : Object.keys(options)[0]
  return h('label', { class: 'field' }, label, list)
}
