/**
 * The iCal subscriptions as an ExternalEventProvider (lib/external-calendar/types.ts):
 * for a window, every enabled subscription's cached feed is expanded and its
 * occurrences are returned as read-only external events.
 *
 * Parsing is memoised per (subscription, cached copy), so scrolling the calendar
 * expands windows without parsing the feed again. A feed that cannot be read, or
 * has no cached copy yet, contributes nothing and never fails the others; the list
 * is then marked as incomplete (merge.ts), as it is when the time ran out. An older
 * cached copy counts as an answer.
 */
import { markIncomplete } from '../merge'
import type { ExternalEvent, ExternalEventProvider } from '../types'
import { DEFAULT_BUDGET_MS, expandFeedWithin } from './expand'
import { routeForIcsEvent } from './key'
import { parseCalendar, type ParsedCalendar } from './parse'
import type { IcsFeedCache, IcsSubscription } from './types'
import { calTrace } from '../../calendar-trace'

export interface IcsProviderDeps {
  /** The household and its time zone (floating times are read in it), and the zone all-day dates are read in (default: the household's); null before onboarding. */
  getContext: () => Promise<{ householdId: string; timezone: string; allDayZone?: string } | null>
  /** The household's subscriptions with their fetch state (fetched_at says whether, and which, copy exists); never the feed text. */
  list: (householdId: string) => Promise<IcsSubscription[]>
  /** The saved copy of one feed; read only when the memo does not hold it. */
  loadCache: (subscriptionId: string) => Promise<IcsFeedCache | null>
  /** For tests. */
  parse?: (text: string) => ParsedCalendar
  /** The time one feed may spend expanding one window (default: expand.ts DEFAULT_BUDGET_MS); for tests. */
  budgetMs?: number
  /** The clock for the budget, in ms; for tests. */
  now?: () => number
  /**
   * Called when a feed ran out of its time budget, so the app can say so in the
   * subscription's status (the provider itself writes nothing).
   */
  onTooComplex?: (subscriptionId: string) => void | Promise<void>
}

/** The status line of a feed that took too long to expand (also used by the repository for display). */
export const TOO_COMPLEX_MESSAGE = 'this calendar is too complex to show in full, so some events may be missing'

/** The provider, plus the route its events open (the optional routeFor of the shared seam). */
export type IcsProvider = ExternalEventProvider & {
  /**
   * With `only`, one subscription, read for one event the person has open: it gets the whole time budget for its
   * expansion and is never given up for time spent waiting, because an empty answer would say the event is gone.
   */
  list(range: { start: Date; end: Date }, only?: string): Promise<ExternalEvent[]>
  routeFor(event: ExternalEvent): string
  isActive(): Promise<boolean>
}

export function createIcsProvider(deps: IcsProviderDeps): IcsProvider {
  const parse = deps.parse ?? parseCalendar
  const memo = new Map<string, { fetchedAt: string; feed: ParsedCalendar }>()

  /**
   * The parsed copy of an enabled subscription; the body is read and parsed only when the memo does not hold this copy.
   * `parseMs` is the parse's duration for the calendar trace, null when the memo held it.
   */
  const feedOf = async (sub: IcsSubscription, outOfTime: () => boolean): Promise<{ feed: ParsedCalendar; parseMs: number | null } | null> => {
    if (sub.fetched_at === null) return null
    const hit = memo.get(sub.id)
    if (hit && hit.fetchedAt === sub.fetched_at) return { feed: hit.feed, parseMs: null }
    // A parse cannot be stopped half way, so none starts once the budget is spent; the next call parses it.
    if (outOfTime()) return null
    const cache = await deps.loadCache(sub.id)
    if (!cache) return null
    // Another read may have parsed this copy meanwhile (the calendar and an open event read it in the same flush).
    const parsed = memo.get(sub.id)
    if (parsed && parsed.fetchedAt === cache.fetched_at) return { feed: parsed.feed, parseMs: null }
    if (outOfTime()) return null
    const parseStart = Date.now()
    const feed = parse(cache.body)
    const parseMs = Date.now() - parseStart
    memo.set(sub.id, { fetchedAt: cache.fetched_at, feed })
    return { feed, parseMs }
  }

  return {
    kind: 'ics',
    routeFor: routeForIcsEvent,
    /** Active when any subscription is enabled, whatever the EventKit permission is. */
    async isActive() {
      const ctx = await deps.getContext()
      return !!ctx && (await deps.list(ctx.householdId)).some((s) => s.enabled)
    },
    async selection() {
      const ctx = await deps.getContext()
      return ctx ? (await deps.list(ctx.householdId)).filter((s) => s.enabled).map((s) => s.id).join() : ''
    },
    async list(range, only?: string) {
      const ctx = await deps.getContext()
      if (!ctx) return []
      const out: ExternalEvent[] = []
      let complete = true
      const live = new Set<string>()
      // One budget for the whole call, however many feeds there are: the screen waits for all of them.
      const now = deps.now ?? Date.now
      const began = now()
      const total = deps.budgetMs ?? DEFAULT_BUDGET_MS
      const outOfTime = () => only === undefined && now() - began >= total
      let feedIndex = -1
      for (const sub of await deps.list(ctx.householdId)) {
        live.add(sub.id)
        if (!sub.enabled) continue
        feedIndex += 1
        if (only !== undefined && sub.id !== only) continue
        try {
          const parsed = outOfTime() ? null : await feedOf(sub, outOfTime)
          if (!parsed) {
            complete = false
            continue
          }
          const { feed, parseMs } = parsed
          const expandStart = Date.now()
          const { occurrences, tooComplex } = expandFeedWithin(feed, range, {
            floatingZone: ctx.timezone,
            allDayZone: ctx.allDayZone ?? ctx.timezone,
            budgetMs: only === undefined ? Math.max(1, total - (now() - began)) : total,
            now: deps.now,
          })
          // Calendar trace: the feed by its position only (never its name or address), the parse (null: memo hit)
          // and the expansion, both synchronous on the JS thread, and the occurrences found.
          calTrace('ics.feed', {
            i: feedIndex,
            parseMs: parseMs ?? undefined,
            cached: parseMs === null,
            expandMs: Date.now() - expandStart,
            n: occurrences.length,
            tooComplex,
          })
          if (tooComplex) complete = false
          if (tooComplex && sub.last_error !== TOO_COMPLEX_MESSAGE) {
            try {
              await deps.onTooComplex?.(sub.id)
            } catch {
              // The status is a courtesy; the events found so far are still shown.
            }
          }
          for (const o of occurrences) {
            out.push({
              key: `ics:${sub.id}:${o.uid}:${o.start.toISOString()}`,
              sourceKind: 'ics',
              sourceId: sub.id,
              sourceName: sub.name,
              eventId: o.uid,
              title: o.title,
              start: o.start,
              // All-day convention of the seam: the last day, inclusive (an iCalendar DTEND is exclusive).
              end: o.allDay ? new Date(o.end.getTime() - 1) : o.end,
              allDay: o.allDay,
              location: o.location,
              notes: o.notes,
              color: sub.color,
              memberIds: [...sub.memberIds],
              readOnly: true,
            })
          }
        } catch {
          // A feed that cannot be read shows nothing; the others are unaffected.
          complete = false
        }
      }
      for (const id of [...memo.keys()]) if (!live.has(id)) memo.delete(id)
      out.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      return complete ? out : markIncomplete(out)
    },
  }
}
