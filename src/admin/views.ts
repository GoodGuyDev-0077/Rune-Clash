// Every view but the single player. A view builds its controls once, and then shows whatever the address asks for.
import { BATTLES } from '../rules/ladder.ts'
import { rankOf } from '../rules/rank.ts'
import type { Ban, BattleRow, DuelRow, LogRow, Overview, PlayerRow, Show, Sort, SpellRow } from '../wire.ts'
import { ask } from './api.ts'
import { columns } from './charts.ts'
import { ago, clockTime, h, onDay, pager, playerLink, plural, select, table, tenth, utcDay, when, whole, type Children, type Column } from './dom.ts'
import { averageOf, countIn, ENOUGH, hashOf, percent, troubles, verdictOn, type Place, type Verdict, type View } from './logic.ts'

/** Changes the address of this view. replace: without a step for the back button. */
export type Go = (query: Record<string, string | number>, replace?: boolean) => void
export type Open = (page: HTMLElement, go: Go) => (place: Place, over: AbortSignal) => Promise<void>

/** The colours of the three kinds of duel. Checked for colour-blind eyes on this background. */
const KINDS = { ranked: '#c98500', story: '#3987e5', friend: '#d55181' }
const KIND_NAMES: Record<string, string> = { ranked: 'Ranked', story: 'Story', friend: 'Friends' }
const PLAIN = '#a29d95'
const RANGES = { 7: '7 days', 30: '30 days', 90: '90 days' }

export const rankName = (rating: number): string => { const { name, step } = rankOf(rating); return step ? `${name} ${step}` : name }
export const banned = (ban: Ban | null): HTMLElement | null => ban && h('span', { class: 'bad' }, 'Banned ', ban.until ? ['until ', onDay(ban.until)] : 'for good')
export const share = (part: number, of: number): string => (of ? percent(part / of) : '–')

const results = () => h('div', { class: 'results' }, h('p', { class: 'empty' }, 'Loading…'))
const rangeIn = (query: URLSearchParams): string => (Object.hasOwn(RANGES, query.get('days') ?? '') ? query.get('days')! : '30')
const ranges = (query: URLSearchParams, go: Go) => select('The last', RANGES, rangeIn(query), (days) => go({ days: days === '30' ? '' : days }))
const query = (values: Record<string, string | number>) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)]))

const overview: Open = (page, go) => {
  const controls = h('div', { class: 'controls' }), out = results()
  const present = h('dl', { class: 'figures results' })
  page.append(h('h1', {}, 'Overview'), present, controls, out)
  return async (place, over) => {
    controls.replaceChildren(ranges(place.query, go))
    const { now, players, days, back, ranked } = await ask<Overview>('GET', `/overview?days=${rangeIn(place.query)}`, undefined, over)
    const sum = (of: (day: Overview['days'][number]) => number) => days.reduce((total, day) => total + of(day), 0)
    const played = sum((d) => d.minutes)
    const names = days.map((d) => utcDay(d.day))
    const figure = (value: Children, name: string) => h('div', {}, h('dt', {}, name), h('dd', {}, value))
    const returns = ([['the day after', back.day1], ['after 7 days', back.day7], ['after 30 days', back.day30]] as const)
    const known = returns.filter((r) => r[1] !== null)
    present.replaceChildren(
      figure(now.rooms, 'Open rooms now'), figure(now.waiting, 'Waiting for an opponent now'),
      figure(players.total, 'Players in total'), figure(players.named, 'With an account of their own'), figure(players.banned, 'Banned'))
    out.replaceChildren(
      h('dl', { class: 'figures' },
        figure(sum((d) => d.joined), 'New players'), figure(sum((d) => d.story + d.ranked + d.friend), 'Duels'),
        figure(played < 120 ? plural(Math.round(played), 'minute') : plural(Math.round(played / 60), 'hour'), 'Played')),
      h('div', { class: 'charts' },
        columns('Players active', names, [{ name: 'active', color: PLAIN, values: days.map((d) => d.active) }], 'Played a duel, or changed their save.'),
        columns('New players', names, [{ name: 'joined', color: PLAIN, values: days.map((d) => d.joined) }], 'Every new browser counts, also one of an old player who hasn’t signed in.'),
        columns('Duels', names, (Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => ({ name: KIND_NAMES[k], color: KINDS[k], values: days.map((d) => d[k]) }))),
        columns('Minutes played', names, [{ name: 'minutes', color: PLAIN, values: days.map((d) => Math.round(d.minutes)) }], 'Time spent in duels, by all players together.')),
      h('details', {}, h('summary', {}, 'The same as a table'), table('By day', [
        { head: 'Day (UTC)', main: true, cell: (d) => utcDay(d.day) }, { head: 'Active', num: true, cell: (d) => d.active }, { head: 'New', num: true, cell: (d) => d.joined },
        { head: 'Ranked', num: true, cell: (d) => d.ranked }, { head: 'Story', num: true, cell: (d) => d.story }, { head: 'Friends', num: true, cell: (d) => d.friend },
        { head: 'Minutes', num: true, cell: (d) => Math.round(d.minutes) },
      ], [...days].reverse())),
      h('h3', {}, 'Ranked duels'),
      h('p', { class: 'prose' }, `${plural(ranked.people, 'duel')} between two people, and ${whole(ranked.bots)} against a bot, because nobody else was there in time. ${ranked.broken === 1 ? '1 broke off because a connection failed, and doesn’t' : `${whole(ranked.broken)} broke off because a connection failed, and don’t`} count.`),
      h('h2', {}, 'Who comes back'),
      h('dl', { class: 'figures' }, returns.map(([name, part]) => figure(part === null ? '–' : percent(part), name[0].toUpperCase() + name.slice(1)))),
      h('p', { class: 'prose' }, known.length
        ? `Of every 100 new players, ${known.map(([name, part]) => `${Math.round(part! * 100)} were back ${name}`).join(', ')}. When these numbers rise, the game gives people more reason to return.`
        : 'Nobody joined long enough ago to say.', known.length > 0 && known.length < 3 && ' A dash means that nobody joined long enough ago.'),
    )
  }
}

const SHOWS: Record<Show, string> = { all: 'Everybody', named: 'With an account', guests: 'Guests', banned: 'Banned', imported: 'Rating from an old save' }
const SORTS: Record<Sort, string> = { seen: 'Last seen', new: 'Newest', rating: 'Rating', level: 'Level', duels: 'Ranked duels', name: 'Name' }
type Players = { total: number; rows: PlayerRow[] }

const nameColumn: Column<PlayerRow> = { head: 'Player', main: true, cell: (p) => playerLink(p) }
const ratingColumns: Column<PlayerRow>[] = [
  { head: 'Rating', num: true, cell: (p) => String(p.rating) },
  { head: 'Rank', cell: (p) => [rankName(p.rating), p.imported !== null && h('small', {}, ` brought over ${p.imported}`)] },
  { head: 'Ranked duels', num: true, cell: (p) => p.duels },
  { head: 'Won', num: true, cell: (p) => share(p.wins, p.duels) },
  { head: 'Level', num: true, cell: (p) => p.level },
]

const players: Open = (page, go) => {
  const filters = h('div', { class: 'part' }), out = results()
  const read = () => ({ q: search.value.trim(), show: shown.query.get('show') ?? '', sort: shown.query.get('sort') ?? '' })
  let shown: Place, typing: ReturnType<typeof setTimeout>
  const search = h('input', { type: 'search', maxlength: 40, autocomplete: 'off', spellcheck: 'false', oninput: () => {
    clearTimeout(typing)
    typing = setTimeout(() => { if (page.isConnected) go(read(), true) }, 300)
  } })
  page.append(h('h1', {}, 'Players'), h('div', { class: 'controls' }, h('label', { class: 'field' }, 'Name, or # and number', search), filters), out)
  return async (place, over) => {
    shown = place
    clearTimeout(typing)
    const q = place.query.get('q') ?? '', show = place.query.get('show') ?? 'all', sort = place.query.get('sort') ?? 'seen', at = countIn(place.query, 'page')
    if (search.value.trim() !== q) search.value = q
    if (!filters.contains(document.activeElement) || !filters.childNodes.length) filters.replaceChildren(
      select('Show', SHOWS, show, (value) => go({ ...read(), show: value === 'all' ? '' : value })),
      select('Sort by', SORTS, sort, (value) => go({ ...read(), sort: value === 'seen' ? '' : value })))
    const { total, rows } = await ask<Players>('GET', `/players?${query({ q, show, sort, page: at })}`, undefined, over)
    out.replaceChildren(
      h('p', { class: 'count', role: 'status' }, plural(total, 'player')),
      table('Players', [
        nameColumn,
        { head: 'Account', cell: (p) => [p.guest ? 'Guest' : 'Signed up', p.site === 'crazygames' && ', CrazyGames'] },
        ...ratingColumns,
        { head: 'Story', num: true, cell: (p) => `${p.won}/${BATTLES.length}` },
        { head: 'Joined', cell: (p) => onDay(p.joined) }, { head: 'Last seen', cell: (p) => ago(p.seen) },
        { head: 'Ban', cell: (p) => banned(p.ban) },
      ], rows, { open: (p) => `#players/${p.id}`, empty: q ? `Nobody is called “${q}” here.` : 'Nobody here.' }),
      pager(at, total, (to) => go({ ...read(), page: to })) ?? '')
  }
}

const leaderboard: Open = (page, go) => {
  const out = results()
  page.append(h('h1', {}, 'Leaderboard'), h('p', { class: 'prose' }, 'Banned players, and those who haven’t finished a ranked duel, have no place.'), out)
  return async (place, over) => {
    // From the top every time, because a place is the number of those above.
    const more = countIn(place.query, 'more')
    const lists = await Promise.all(Array.from({ length: Math.min(more, 40) + 1 }, (_, at) => ask<Players>('GET', `/players?${query({ q: '', show: 'all', sort: 'rating', page: at })}`, undefined, over)))
    const rows = lists.flatMap((l) => l.rows)
    const places = new Map(rows.filter((p) => p.duels && !p.ban).map((p, i) => [p, i + 1]))
    out.replaceChildren(
      table('Leaderboard', [{ head: 'Place', num: true, cell: (p) => places.get(p) ?? '–' }, nameColumn, ...ratingColumns, { head: 'Ban', cell: (p) => banned(p.ban) }], rows,
        { open: (p) => `#players/${p.id}`, tone: (p) => !places.has(p) && 'faded', empty: 'Nobody has played yet.' }),
      rows.length < lists[0].total ? h('button', { type: 'button', onclick: () => go({ more: more + 1 }, true) }, 'Show 50 more') : '')
  }
}

const RESULTS: Record<string, string> = { win: 'Won', lose: 'Lost', draw: 'Draw' }
const ENDS: Record<DuelRow['ended'], string> = { open: 'Still going on', done: '', left: 'gave up', broken: 'Connection broke' }
const battleAt = (id: string | null) => BATTLES.findIndex((b) => b.id === id)

function result(d: DuelRow): Children {
  if (d.ended === 'open' || d.ended === 'broken') return ENDS[d.ended]
  if (!d.outcome) return 'Left in the middle'
  return [RESULTS[d.outcome], d.ended === 'left' && h('small', {}, d.outcome === 'win' ? ' the other gave up' : ' gave up')]
}
/** alone: all of them belong to one player, who needs no column. */
export const duelColumns = (alone = false): Column<DuelRow>[] => [
  { head: 'Began', cell: (d) => when(d.at) },
  ...(alone ? [] : [{ head: 'Player', main: true, cell: (d: DuelRow) => playerLink(d.player) }]),
  { head: 'Result', cell: result },
  { head: 'Against', cell: (d) => [playerLink(d.foe), d.bot && h('small', {}, ' bot')] },
  { head: 'Kind', cell: (d) => [KIND_NAMES[d.mode], d.battle && ` ${battleAt(d.battle) + 1 || d.battle}`, d.hard && h('small', {}, ' hard')] },
  { head: 'Rating', num: true, cell: (d) => d.rating && [`${d.rating.after}`, h('small', {}, ` ${signed(d.rating.after - d.rating.before)}`)] },
  { head: 'Length', num: true, cell: (d) => (d.ended === 'open' ? '' : clockTime(d.seconds)) },
]
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0')

const duels: Open = (page, go) => {
  const controls = h('div', { class: 'controls' }), out = results()
  page.append(h('h1', {}, 'Duels'), controls, out)
  return async (place, over) => {
    const mode = place.query.get('mode') ?? '', outcome = place.query.get('outcome') ?? '', player = countIn(place.query, 'player') || '', at = countIn(place.query, 'page')
    controls.replaceChildren(
      select('Kind', { '': 'All kinds', ...KIND_NAMES }, mode, (value) => go({ mode: value, outcome, player })),
      select('Result', { '': 'All results', ...RESULTS }, outcome, (value) => go({ mode, outcome: value, player })),
      player ? h('p', {}, 'Only of ', h('a', { href: `#players/${player}` }, `player ${player}`), ' ', h('button', { type: 'button', onclick: () => go({ mode, outcome }) }, 'Show everybody’s')) : '')
    const { total, rows } = await ask<{ total: number; rows: DuelRow[] }>('GET', `/duels?${query({ mode, outcome, player, page: at })}`, undefined, over)
    out.replaceChildren(
      h('p', { class: 'count', role: 'status' }, `${plural(total, 'duel')}. The result is the one of the player named first.`),
      table('Duels', duelColumns(), rows, { empty: 'No such duels.' }),
      pager(at, total, (to) => go({ mode, outcome, player, page: to })) ?? '')
  }
}

const story: Open = (page) => {
  const out = results()
  page.append(h('h1', {}, 'Story'), out)
  return async (_, over) => {
    const rows = await ask<BattleRow[]>('GET', '/battles', undefined, over)
    const { stop, hard } = troubles(rows)
    const title = (r: BattleRow) => `${battleAt(r.battle) + 1 || '?'}. ${r.name}`
    const called = (r: BattleRow) => `battle ${battleAt(r.battle) + 1}, ${r.name}`
    const most = Math.max(1, ...rows.map((r) => r.reached))
    const bar = (r: BattleRow) => h('span', { class: 'reach', title: `${r.won} won it, ${r.reached - r.won} have it ahead of them` },
      h('i', { style: `width:${(r.won / most) * 100}%` }), h('i', { class: 'stuck', style: `width:${((r.reached - r.won) / most) * 100}%` }))
    out.replaceChildren(
      h('p', { class: 'prose' }, stop
        ? `Most players stop at ${called(stop)}: ${stop.reached - stop.won} of the ${stop.reached} who got there haven’t won it.${hard ? ` The hardest is ${called(hard)}: ${tenth(hard.tries / hard.wins)} tries for each win.` : ''} Tries on Hard are left out.`
        : `Fewer than ${ENOUGH} players have reached any battle. That is too few to say where they stop.`),
      h('ul', { class: 'legend' }, h('li', {}, h('i', { class: 'won' }), 'Players who won it'), h('li', {}, h('i', { class: 'stuck' }), 'Reached it, and haven’t won it')),
      table('Story battles', [
        { head: 'Battle', main: true, cell: (r) => [title(r), r === stop && h('small', { class: 'gold' }, ' most stop here'), r === hard && h('small', { class: 'gold' }, ' hardest')] },
        { head: 'Chapter', num: true, cell: (r) => r.chapter },
        { head: 'How far players get', cell: bar },
        { head: 'Reached', num: true, cell: (r) => r.reached }, { head: 'Won', num: true, cell: (r) => r.won },
        { head: 'Not won', num: true, cell: (r) => share(r.reached - r.won, r.reached) },
        { head: 'Tries', num: true, cell: (r) => r.tries },
        { head: 'Tries per win', num: true, cell: (r) => (r.wins ? tenth(r.tries / r.wins) : '–') },
        { head: 'Left in the middle', num: true, cell: (r) => [share(r.left, r.tries)] },
        { head: 'Length', num: true, cell: (r) => (r.tries ? clockTime(r.seconds) : '–') },
      ], rows, { empty: 'Nobody has played the story yet.', tone: (r) => (r === stop || r === hard) && 'noted' }))
  }
}

const VERDICTS: Record<Verdict, string> = { strong: 'Wins more than the others', weak: 'Wins less than the others', usual: '', few: 'Too few to say', never: 'Never brought' }

const spells: Open = (page, go) => {
  const controls = h('div', { class: 'controls' }), out = results()
  page.append(h('h1', {}, 'Spells'), controls, out)
  return async (place, over) => {
    controls.replaceChildren(ranges(place.query, go))
    const rows = (await ask<SpellRow[]>('GET', `/spells?days=${rangeIn(place.query)}`, undefined, over)).sort((a, b) => b.duels - a.duels)
    const average = averageOf(rows), most = Math.max(1, ...rows.map((r) => r.duels))
    const verdicts = new Map(rows.map((r) => [r, verdictOn(r, average)]))
    const named = (verdict: Verdict) => rows.filter((r) => verdicts.get(r) === verdict).map((r) => r.name).join(', ')
    const strong = named('strong'), weak = named('weak'), never = named('never')
    out.replaceChildren(
      h('p', { class: 'prose' }, !rows.some((r) => r.duels) ? 'No ranked duels in this time.' : [`Ranked duels only. A book wins ${percent(average)} of the time on average. `,
        strong ? `Wins clearly more often, perhaps too strong: ${strong}. ` : 'No spell wins clearly more often than that. ', weak && `Wins clearly less often: ${weak}. `, never && `Never brought: ${never}. `,
        `Fewer than ${ENOUGH} duels say nothing about how often a spell wins.`]),
      table('Spells', [
        { head: 'Spell', main: true, cell: (r) => r.name },
        { head: 'How often brought', cell: (r) => h('span', { class: 'reach' }, h('i', { style: `width:${(r.duels / most) * 100}%` })) },
        { head: 'Brought', num: true, cell: (r) => r.duels },
        { head: 'Won', num: true, cell: (r) => (r.duels < ENOUGH ? '–' : [percent(r.wins / r.duels), h('small', {}, ` of ${whole(r.duels)}`)]) },
        { head: 'Cast per duel', num: true, cell: (r) => (r.duels ? tenth(r.casts / r.duels) : '–') },
        { head: 'Worth knowing', cell: (r) => { const v = verdicts.get(r)!; return h('span', { class: v === 'strong' || v === 'never' ? 'gold' : null }, VERDICTS[v]) } },
      ], rows))
  }
}

const ACTIONS: Record<string, string> = { ban: 'Banned', unban: 'Ban lifted', name: 'Renamed', rating: 'Rating changed', ink: 'Ink changed', recovery: 'New recovery code', delete: 'Deleted' }
export const logColumns = (alone = false): Column<LogRow>[] => [
  { head: 'When', cell: (l) => when(l.at) },
  { head: 'What', cell: (l) => ACTIONS[l.action] ?? l.action },
  ...(alone ? [] : [{ head: 'Player', main: true, cell: (l: LogRow) => l.player && playerLink(l.player) }]),
  { head: 'Details', cell: (l) => h('span', { class: 'long' }, l.detail) },
]
const log: Open = (page, go) => {
  const out = results()
  page.append(h('h1', {}, 'Log'), h('p', { class: 'prose' }, 'Everything that was changed from this page.'), out)
  return async (place, over) => {
    const at = countIn(place.query, 'page')
    const { total, rows } = await ask<{ total: number; rows: LogRow[] }>('GET', `/log?page=${at}`, undefined, over)
    out.replaceChildren(table('Log', logColumns(), rows, { empty: 'Nothing has been changed yet.' }), pager(at, total, (page) => go({ page })) ?? '')
  }
}

export const OPEN: Record<View, Open> = { overview, players, leaderboard, duels, story, spells, log }
export const allDuels = (player: number): string => hashOf('duels', { player })
