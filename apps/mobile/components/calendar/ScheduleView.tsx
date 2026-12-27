import React, { useMemo, useCallback } from 'react'
import {
  View,
  TouchableOpacity,
  SectionList,
  StyleSheet,
  ActivityIndicator,
} from 'react-native'
import { Text } from '../ui/Text'
import { useAppTheme, type Palette } from '../../theme'
import { MemberAvatarStack } from '../household/MemberAvatarStack'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useTextSize } from '../ui/Text'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { calendarFontSize, eventsOnDay } from '../../lib/calendar-layout'
import { calTimed } from '../../lib/calendar-trace'
import { resolveEventColor } from '../../lib/event-colors'
import { isWeekend } from '../../lib/calendar-display'
import { usePastEvents } from '../../hooks/usePastEvents'
import { useTodayKey } from '../../hooks/useTodayKey'

interface CalendarEvent {
  id: string
  title: string
  start_time: string
  end_time?: string
  all_day?: boolean
  location?: string
  color_override?: string
  members?: { name: string; color: string } | null
  /** Every member (schema v4), primary first. */
  assignees?: { id: string; name: string; color: string }[]
  isSynced?: boolean
  /** The device calendar an external event comes from, named in its VoiceOver label. */
  sourceName?: string
  /** A repeating meal's category swatch key, resolved with the theme (getEventColor). */
  swatch?: string | null
}

interface ScheduleViewProps {
  events: CalendarEvent[]
  selectedDate: Date
  onSelectEvent: (event: CalendarEvent) => void
  onLoadMore?: () => void
  isLoadingMore?: boolean
  /** Show only the selected day (used beside the month grid on wide screens). */
  singleDay?: boolean
  /** Draw events that have ended fainter. */
  dimPast?: boolean
  shadeWeekends?: boolean
  /** Household timezone: `singleDay` matches the month grid's days with it, and `dimPast` reads "now" in it. */
  householdTimezone?: string
  /** Pull to refresh: the list is read again (device calendar events are read live). */
  onRefresh?: () => void
  refreshing?: boolean
}

/** The event's colour; a repeating meal's swatch key is resolved in the current theme's `palette`. */
function getEventColor(event: CalendarEvent, fallback: string, palette: Palette): string {
  return resolveEventColor(event, fallback, palette)
}

/**
 * Local YYYY-MM-DD key for a Date.
 *
 * Section keys, `isToday` and the grouping key must all be derived the same
 * way. `start_time.slice(0, 10)` reads the *UTC* date out of the stored ISO
 * string, so at UTC-8 an event at 2026-01-15T03:30:00Z (local Jan 14, 7:30 PM)
 * grouped under "2026-01-15" while its section key was "2026-01-14" — every
 * evening event landed in tomorrow's section.
 */
function toLocalDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = (date.getMonth() + 1).toString().padStart(2, '0')
  const d = date.getDate().toString().padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatSectionDate(dateStr: string): string {
  const date = new Date(dateStr + 'T00:00:00')
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}`
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function isToday(dateStr: string): boolean {
  const date = new Date(dateStr + 'T00:00:00')
  return isSameDay(date, new Date())
}

interface Section {
  title: string
  dateKey: string
  data: CalendarEvent[]
}

export default function ScheduleView({
  events,
  selectedDate,
  onSelectEvent,
  onLoadMore,
  isLoadingMore,
  singleDay = false,
  householdTimezone,
  onRefresh,
  refreshing = false,
  dimPast = false,
  shadeWeekends = false,
}: ScheduleViewProps) {
  const { accent, colors } = useAppTheme()
  const { formatTimeRange, preference: timeFormat } = useTimeFormat()
  const { roomy } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['sectionHeader', 'eventItem', 'emptyItem']), [colors, roomy])
  const { breakpoint: bp } = useBreakpoint()
  const badgeFont = calendarFontSize(10, bp)
  const isPast = usePastEvents(events, householdTimezone, dimPast)
  // The list draws its rows again when this changes.
  // The "Today" heading is the device's day (isToday above), so the device's midnight moves it.
  const todayKey = useTodayKey()
  const drawnWith = useMemo(() => [timeFormat, isPast, shadeWeekends, todayKey], [timeFormat, isPast, shadeWeekends, todayKey])

  const sections: Section[] = useMemo(() => {
    if (singleDay) {
      // Same household-timezone day test as the month grid, so the pane lists
      // exactly what the selected cell shows, multi-day spans included.
      const key = toLocalDateKey(selectedDate)
      // Timed for the calendar trace: every event of the range goes through the household-zone conversion.
      const dayEvents = calTimed('day.layout', () => eventsOnDay(events, selectedDate, householdTimezone), (shown) => ({
        events: events.length,
        shown: shown.length,
      }))
      return [
        {
          title: formatSectionDate(key),
          dateKey: key,
          data: dayEvents.length > 0 ? dayEvents : [{ id: `empty-${key}`, title: '', start_time: key, _empty: true } as CalendarEvent & { _empty: boolean }],
        },
      ]
    }

    // Group events by date
    const grouped: Record<string, CalendarEvent[]> = {}

    for (const event of events) {
      const start = new Date(event.start_time)
      if (Number.isNaN(start.getTime())) continue
      // All-day events are stored at local midnight; timed events need the
      // local calendar day, not the UTC one.
      const date = toLocalDateKey(start)
      if (!grouped[date]) grouped[date] = []
      grouped[date].push(event)
    }

    // Build sections with dates over a range, showing empty days too
    const startDate = new Date(selectedDate)
    startDate.setDate(startDate.getDate() - 1)
    const endDate = new Date(selectedDate)
    endDate.setDate(endDate.getDate() + 30)

    const result: Section[] = []
    const cursor = new Date(startDate)

    while (cursor <= endDate) {
      const key = toLocalDateKey(cursor)
      const dayEvents = grouped[key] || []
      result.push({
        title: formatSectionDate(key),
        dateKey: key,
        data: dayEvents.length > 0 ? dayEvents : [{ id: `empty-${key}`, title: '', start_time: key, _empty: true } as CalendarEvent & { _empty: boolean }],
      })
      cursor.setDate(cursor.getDate() + 1)
    }

    return result
  }, [events, selectedDate, singleDay, householdTimezone])

  const renderSectionHeader = useCallback(
    ({ section }: { section: Section }) => {
      const today = isToday(section.dateKey)
      const weekend = shadeWeekends && isWeekend(new Date(section.dateKey + 'T00:00:00').getDay())
      return (
        <View
          style={[styles.sectionHeader, weekend && styles.weekend, today && { backgroundColor: colors.primaryLight }]}
        >
          <Text style={[styles.sectionHeaderText, today && { color: accent }]}>
            {section.title}
          </Text>
          {today && (
            <View style={[styles.todayBadge, { backgroundColor: accent }]}>
              <Text style={[styles.todayBadgeText, { fontSize: badgeFont }]}>Today</Text>
            </View>
          )}
        </View>
      )
    },
    [accent, colors.primaryLight, badgeFont, styles, shadeWeekends]
  )

  const eventTimes = useCallback(
    (event: CalendarEvent): string => {
      if (event.all_day) return 'All day'
      return formatTimeRange(new Date(event.start_time), event.end_time ? new Date(event.end_time) : null)
    },
    [formatTimeRange]
  )

  const renderItem = useCallback(
    ({ item }: { item: CalendarEvent & { _empty?: boolean } }) => {
      if (item._empty) {
        return (
          <View style={styles.emptyItem}>
            <Text style={styles.emptyText}>No events</Text>
          </View>
        )
      }

      const event = item
      const past = isPast(event)
      const color = getEventColor(event, accent, colors)
      // A past event has no alpha on its words: they take the secondary colour, which reads at 4.5:1.
      return (
        <TouchableOpacity
          style={styles.eventItem}
          onPress={() => onSelectEvent(event)}
          accessibilityLabel={`${event.title}, ${eventTimes(event)}${event.location ? `, at ${event.location}` : ''}${event.members?.name ? `, ${event.members.name}` : ''}${event.sourceName ? `, ${event.sourceName}` : ''}`}
          accessibilityRole="button"
        >
          <View style={[styles.colorDot, past ? [styles.pastDot, { borderColor: color }] : { backgroundColor: color }]} />
          <View style={styles.eventContent}>
            <Text style={styles.eventTime}>{eventTimes(event)}</Text>
            <Text style={[styles.eventTitle, past && styles.pastTitle]} numberOfLines={1}>{event.title}</Text>
            {event.location && (
              <Text style={[styles.eventLocation, past && styles.pastLocation]} numberOfLines={1}>{event.location}</Text>
            )}
          </View>
          {event.assignees && event.assignees.length > 0 ? (
            <View style={styles.avatars}>
              <MemberAvatarStack members={event.assignees} size={28} dim={past} />
            </View>
          ) : null}
        </TouchableOpacity>
      )
    },
    [onSelectEvent, accent, colors, styles, eventTimes, isPast]
  )

  const renderFooter = useCallback(() => {
    if (!isLoadingMore) return null
    return (
      <View style={styles.loadingFooter}>
        <ActivityIndicator size="small" color={accent} />
      </View>
    )
  }, [isLoadingMore, accent, styles])

  return (
    <SectionList
      sections={sections}
      renderSectionHeader={renderSectionHeader}
      renderItem={renderItem}
      extraData={drawnWith}
      keyExtractor={(item) => item.id}
      stickySectionHeadersEnabled
      onRefresh={onRefresh}
      refreshing={onRefresh ? refreshing : undefined}
      onEndReached={onLoadMore}
      onEndReachedThreshold={0.5}
      ListFooterComponent={renderFooter}
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    />
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  contentContainer: {
    paddingBottom: 80,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  weekend: {
    backgroundColor: colors.surfaceSecondary,
  },
  // A ring, not a faded dot: a pale mark this small would vanish.
  pastDot: {
    borderWidth: 2,
  },
  pastTitle: {
    fontWeight: '400',
    color: colors.textSecondary,
  },
  pastLocation: {
    color: colors.textSecondary,
  },
  sectionHeaderText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  todayBadge: {
    marginLeft: 8,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  todayBadgeText: {
    fontSize: 10,
    color: colors.textOnAccent,
    fontWeight: '700',
  },
  eventItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
    minHeight: 56,
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 12,
  },
  eventContent: {
    flex: 1,
  },
  eventTime: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  eventTitle: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  eventLocation: {
    fontSize: 12,
    color: colors.textTertiary,
    marginTop: 2,
  },
  avatars: {
    marginLeft: 12,
  },
  emptyItem: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    color: colors.textDisabled,
    fontStyle: 'italic',
  },
  loadingFooter: {
    paddingVertical: 20,
    alignItems: 'center',
  },
})
