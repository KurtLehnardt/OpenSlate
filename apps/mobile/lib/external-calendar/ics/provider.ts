/**
 * The iCal subscriptions as an ExternalEventProvider (lib/external-calendar/types.ts):
 * for a window, every enabled subscription's cached feed is expanded and its
 * occurrences are returned as read-only external events.
 *
 * Parsing is memoised per (subscription, cached copy), so scrolling the calendar
 * expands windows without parsing the feed again. A feed that cannot be read, or
 * has no cached copy yet, contributes nothing and never fails the others.
 */
import type { ExternalEvent, ExternalEventProvider } from '../types'
import { expandFeed } from './expand'
import { routeForIcsEvent } from './key'
import { parseCalendar, type ParsedCalendar } from './parse'
import type { IcsFeedCache, IcsSubscription } from './types'

export interface IcsProviderDeps {
  /** The household and its time zone (floating times are read in it), and the zone all-day dates are read in (default: the household's); null before onboarding. */
  getContext: () => Promise<{ householdId: string; timezone: string; allDayZone?: string } | null>
  listWithCache: (householdId: string) => Promise<{ sub: IcsSubscription; cache: IcsFeedCache | null }[]>
  /** For tests. */
  parse?: (text: string) => ParsedCalendar
}

/** The provider, plus the route its events open (the optional routeFor of the shared seam). */
export type IcsProvider = ExternalEventProvider & { routeFor(event: ExternalEvent): string }

export function createIcsProvider(deps: IcsProviderDeps): IcsProvider {
  const parse = deps.parse ?? parseCalendar
  const memo = new Map<string, { fetchedAt: string; feed: ParsedCalendar }>()

  const feedOf = (sub: IcsSubscription, cache: IcsFeedCache): ParsedCalendar => {
    const hit = memo.get(sub.id)
    if (hit && hit.fetchedAt === cache.fetched_at) return hit.feed
    const feed = parse(cache.body)
    memo.set(sub.id, { fetchedAt: cache.fetched_at, feed })
    return feed
  }

  return {
    kind: 'ics',
    routeFor: routeForIcsEvent,
    async list(range) {
      const ctx = await deps.getContext()
      if (!ctx) return []
      const out: ExternalEvent[] = []
      const live = new Set<string>()
      for (const { sub, cache } of await deps.listWithCache(ctx.householdId)) {
        live.add(sub.id)
        if (!sub.enabled || !cache) continue
        try {
          const feed = feedOf(sub, cache)
          for (const o of expandFeed(feed, range, { floatingZone: ctx.timezone, allDayZone: ctx.allDayZone ?? ctx.timezone })) {
            out.push({
              key: `ics:${sub.id}:${o.uid}:${o.start.toISOString()}`,
              sourceKind: 'ics',
              sourceId: sub.id,
              sourceName: sub.name,
              eventId: o.uid,
              title: o.title,
              start: o.start,
              end: o.end,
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
        }
      }
      for (const id of [...memo.keys()]) if (!live.has(id)) memo.delete(id)
      return out.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    },
  }
}
