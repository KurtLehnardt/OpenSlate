/**
 * The agenda as the units the screen stacks and measures (docs/specs/today-screen.md 3.4, "only whole rows"): how high
 * each is, which of them show, and what the footer counts. Pure.
 */
import type { Agenda, AgendaEvent } from './agenda'
import { planAgenda, SCROLL_LATER, SCROLL_ROWS, unitHeights, type EventText, type TodayMetrics } from './layout'
import { cardDetail, dayHeading, type FooterCounts, type FormatHHmm, type WordedEvent } from './words'

export interface AgendaRow<E> {
  /** Identifies the unit's measured height. */
  key: string
  event: E
  allDay: boolean
  /** The day's name, above the first event of one of the next days. */
  heading?: string
  /** One of today's. */
  later: boolean
}

export interface AgendaView<E> {
  scroll: boolean
  running: { key: string; event: E }[]
  /** The rows to draw. The first `shown` are visible; one or two more are drawn unseen, to know how high they are. */
  rows: AgendaRow<E>[]
  shown: number
  footer: FooterCounts
}

/** Rows drawn beyond the last one that fits: a guess that was too high is found out, and the next one is tried. */
const SPARE_ROWS = 2

const rowKey = (event: AgendaEvent, kind: string) => `${kind}:${event.id}:${event.start_time}`

function rowsOf<E extends AgendaEvent>(agenda: Agenda<E>): AgendaRow<E>[] {
  return [
    ...agenda.later.map((event) => ({ key: rowKey(event, 'later'), event, allDay: false, later: true })),
    ...agenda.days.flatMap((day) =>
      day.events.map(({ event, allDay }, i) => ({
        // With its heading the first row of a day is higher.
        key: rowKey(event, i === 0 ? 'first' : 'day'),
        event,
        allDay,
        later: false,
        ...(i === 0 ? { heading: dayHeading(day.key, agenda.today) } : {}),
      }))
    ),
  ]
}

const textOf = (event: WordedEvent): EventText => ({ title: event.title, avatars: event.assignees?.length ?? 0 })

export interface ViewInput<E extends AgendaEvent> {
  agenda: Agenda<E>
  metrics: TodayMetrics
  /** The width of the agenda. */
  width: number
  /** The height left for the agenda above its footer. */
  available: number
  /** Heights as measured, by key; the others are worked out. */
  measured: ReadonlyMap<string, number>
  withTiles: boolean
  formatHHmm: FormatHHmm
}

export const CHIPS_KEY = 'chips'
export const cardKey = (agenda: Agenda<AgendaEvent>): string => ('event' in agenda.card ? rowKey(agenda.card.event, agenda.card.kind) : agenda.card.kind)

export function agendaView<E extends WordedEvent>({ agenda, metrics, width, available, measured, withTiles, formatHHmm }: ViewInput<E>): AgendaView<E> {
  const guess = unitHeights(metrics, width)
  const height = (key: string, worked: () => number) => measured.get(key) ?? worked()
  const { allDay, card, later } = agenda

  const running = agenda.running.map((event) => ({ key: rowKey(event, 'now'), event }))
  const chips = allDay.length > 0 ? height(CHIPS_KEY, () => guess.chips(allDay.map((c) => ({ title: c.event.title, detail: c.days > 1 })))) + metrics.gap : 0
  const cardHeight = height(cardKey(agenda), () => ('event' in card ? guess.card(textOf(card.event), cardDetail(card, formatHHmm) !== '') : guess.calm()))
  const rows = rowsOf(agenda)
  const plan = planAgenda({
    form: metrics.form,
    available,
    footer: metrics.gap + metrics.footerHeight + 1,
    fixed: chips + cardHeight,
    running: running.map(({ key, event }) => height(key, () => guess.running(textOf(event)))),
    rows: rows.map(({ key, event, heading }) => height(key, () => (heading ? guess.dayRow : guess.row)(textOf(event)))),
    gap: metrics.gap,
  })

  let drawn = rows.slice(0, plan.rows + SPARE_ROWS)
  let shown = plan.rows
  if (plan.scroll) {
    // Nothing to measure: a fixed number, and next days only below the whole of today.
    const limit = withTiles ? SCROLL_ROWS.withTiles : SCROLL_ROWS.alone
    drawn = later.length > SCROLL_LATER ? rows.slice(0, SCROLL_LATER) : rows.slice(0, limit)
    shown = drawn.length
  }
  return {
    scroll: plan.scroll,
    running: running.slice(0, plan.running),
    rows: drawn,
    shown,
    footer: {
      now: running.length - plan.running,
      later: Math.max(0, later.length - shown),
      earlier: agenda.earlier,
      any: agenda.earlier > 0 || allDay.length > 0 || 'event' in card,
    },
  }
}
