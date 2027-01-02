import React, { useMemo, useCallback } from 'react'
import { formatDateForInput } from '@skylite/shared'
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
import { addDaysTo } from '../../lib/event-days'
import { dayRows, rowTimes, scheduleRows, type ScheduleRow } from '../../lib/schedule-rows'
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

/** The days listed: the one before the selected day, the selected day and the 30 after it. */
const LIST_DAYS = 32

type Row = ScheduleRow<CalendarEvent>

interface Section {
  title: string
  dateKey: string
  data: Row[]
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
  const { formatHHmm, formatTimeRange, preference: timeFormat } = useTimeFormat()
  const { roomy } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['sectionHeader', 'eventItem', 'emptyItem']), [colors, roomy])
  const { breakpoint: bp } = useBreakpoint()
  const badgeFont = calendarFontSize(10, bp)
  const isPast = usePastEvents(events, householdTimezone, dimPast)
  // The list draws its rows again when this changes.
  // The "Today" heading is the device's day (isToday above), so the device's midnight moves it.
  const todayKey = useTodayKey()
  const drawnWith = useMemo(() => [timeFormat, isPast, shadeWeekends, todayKey], [timeFormat, isPast, shadeWeekends, todayKey])

  // Both ways list an event on the days the month grid draws it on (lib/event-days.ts).
  const sections: Section[] = useMemo(() => {
    const selected = formatDateForInput(selectedDate)
    const section = (dateKey: string, data: Row[]): Section => ({ title: formatSectionDate(dateKey), dateKey, data })
    if (singleDay) {
      // Timed for the calendar trace: the days of every event of the range are worked out.
      const dayEvents = calTimed('day.layout', () => eventsOnDay(events, selectedDate, householdTimezone), (shown) => ({
        events: events.length,
        shown: shown.length,
      }))
      return [section(selected, dayRows(selected, dayEvents))]
    }
    // Days without events are listed too.
    const days = Array.from({ length: LIST_DAYS }, (_, i) => addDaysTo(selected, i - 1))
    return scheduleRows(events, days, householdTimezone).map((rows, i) => section(days[i], rows))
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

  const renderItem = useCallback(
    ({ item: { event, day } }: { item: Row }) => {
      if (!event) {
        return (
          <View style={styles.emptyItem}>
            <Text style={styles.emptyText}>No events</Text>
          </View>
        )
      }

      const times = rowTimes(event, day, { formatHHmm, formatTimeRange }, householdTimezone)
      const past = isPast(event)
      const color = getEventColor(event, accent, colors)
      // A past event has no alpha on its words: they take the secondary colour, which reads at 4.5:1.
      return (
        <TouchableOpacity
          style={styles.eventItem}
          onPress={() => onSelectEvent(event)}
          accessibilityLabel={`${event.title}, ${times}${event.location ? `, at ${event.location}` : ''}${event.members?.name ? `, ${event.members.name}` : ''}${event.sourceName ? `, ${event.sourceName}` : ''}`}
          accessibilityRole="button"
        >
          <View style={[styles.colorDot, past ? [styles.pastDot, { borderColor: color }] : { backgroundColor: color }]} />
          <View style={styles.eventContent}>
            <Text style={styles.eventTime}>{times}</Text>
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
    [onSelectEvent, accent, colors, styles, formatHHmm, formatTimeRange, householdTimezone, isPast]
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
      keyExtractor={(row) => row.key}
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
