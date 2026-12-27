import React, { memo } from 'react'
import { TouchableOpacity, View } from 'react-native'
import { MemberAvatarStack } from '../household/MemberAvatarStack'
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { isEventColor, resolveEventColor } from '../../lib/event-colors'
import type { AllDayEvent } from '../../lib/today/agenda'
import { MAX_AVATARS, MAX_CHIPS, type TodayMetrics } from '../../lib/today/layout'
import { cardSentence, dayOfText, rowSentence, rowTime, rowWhen, untilText, type FormatHHmm } from '../../lib/today/words'
import { useAppTheme, withAlpha } from '../../theme'
import type { TodayStyles } from './styles'
import { TodayText } from './TodayText'

/** How strongly an event's colour tints its chip: the title on it keeps 4.5:1 in every theme (contrast.test.ts). */
export const CHIP_TINT = 0.2

/** What every part of the agenda is given. All of it keeps its identity between renders. */
export interface AgendaPart {
  metrics: TodayMetrics
  styles: TodayStyles
  formatHHmm: FormatHHmm
  onOpen: (event: CalendarEventData) => void
}

/** Text lines are limited, except on the page of the largest text, where nothing is cut. */
export const linesOf = (metrics: TodayMetrics, lines: number) => (metrics.uncut ? undefined : lines)

/** The colour an event is drawn in, the same as on the calendar. */
function useEventColor(): (event: CalendarEventData) => string {
  const { accent, colors } = useAppTheme()
  return (event) => resolveEventColor(event, accent, colors)
}

interface AllDayChipsProps extends AgendaPart {
  allDay: readonly AllDayEvent<CalendarEventData>[]
  onOpenDay: () => void
}

/** The events that cover the whole day: up to two, then how many more there are. */
export const AllDayChips = memo(function AllDayChips({ allDay, metrics, styles, onOpen, onOpenDay }: AllDayChipsProps) {
  const { accent } = useAppTheme()
  const colorOf = useEventColor()
  const more = allDay.length - MAX_CHIPS
  return (
    <View style={styles.chips}>
      {allDay.slice(0, MAX_CHIPS).map(({ event, day, days }) => {
        const color = colorOf(event)
        const detail = dayOfText(day, days)
        return (
          <TouchableOpacity
            key={event.id}
            style={[styles.chip, styles.chipShare, { backgroundColor: withAlpha(isEventColor(color) ? color.trim() : accent, CHIP_TINT) }]}
            onPress={() => onOpen(event)}
            accessibilityRole="button"
            accessibilityLabel={rowSentence(event, detail ? `All day, ${detail}` : 'All day')}
            accessibilityHint="Opens the event"
          >
            <TodayText style={styles.chipTitle} numberOfLines={linesOf(metrics, detail ? 1 : 2)}>
              {event.title}
            </TodayText>
            {detail ? (
              <TodayText style={styles.chipDetail} numberOfLines={linesOf(metrics, 1)}>
                {detail}
              </TodayText>
            ) : null}
          </TouchableOpacity>
        )
      })}
      {more > 0 ? (
        <TouchableOpacity
          style={[styles.chip, styles.moreChip]}
          onPress={onOpenDay}
          accessibilityRole="button"
          accessibilityLabel={`${more} more all day`}
          accessibilityHint="Opens the day in the calendar"
        >
          <TodayText style={styles.chipTitle}>
            +{more}
          </TodayText>
        </TouchableOpacity>
      ) : null}
    </View>
  )
})

interface RowPartsProps {
  event: CalendarEventData
  /** The time, or "Now". */
  lead: string
  leadTone: 'textSecondary' | 'primaryDark'
  leadStyle: object
  leadWidth: object
  second?: string
  metrics: TodayMetrics
  styles: TodayStyles
}

/**
 * Time, colour bar, title, avatars. Only the words in the middle stretch (docs/specs/today-screen.md 3.3). Stacked, the
 * title stands below the time and the avatars and has the whole width, so that no word of it is broken.
 */
function RowParts({ event, lead, leadTone, leadStyle, leadWidth, second, metrics, styles }: RowPartsProps) {
  const color = useEventColor()(event)
  const { stacked } = metrics
  const time = (
    <TodayText tone={leadTone} style={[leadStyle, stacked ? styles.words : leadWidth]} numberOfLines={linesOf(metrics, 1)}>
      {lead}
    </TodayText>
  )
  const avatars = event.assignees?.length ? <MemberAvatarStack members={event.assignees} size={metrics.avatar} max={MAX_AVATARS} fixed /> : null
  return (
    <>
      {stacked ? null : time}
      <View style={[styles.bar, { backgroundColor: color }]} />
      <View style={styles.words}>
        {stacked ? (
          <View style={styles.stackedHead}>
            {time}
            {avatars}
          </View>
        ) : null}
        <TodayText style={styles.title} numberOfLines={linesOf(metrics, 2)}>
          {event.title}
        </TodayText>
        {/* Until when: never cut. */}
        {second ? (
          <TodayText tone="textSecondary" style={styles.second}>
            {second}
          </TodayText>
        ) : null}
      </View>
      {stacked ? null : avatars}
    </>
  )
}

interface EventRowProps extends AgendaPart {
  event: CalendarEventData
  allDay: boolean
}

/** One later event, or one of the next days. */
export const EventRow = memo(function EventRow({ event, allDay, metrics, styles, formatHHmm, onOpen }: EventRowProps) {
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={() => onOpen(event)}
      accessibilityRole="button"
      accessibilityLabel={rowSentence(event, rowWhen(event, allDay, formatHHmm))}
      accessibilityHint="Opens the event"
    >
      <RowParts event={event} lead={rowTime(event, allDay, formatHHmm)} leadTone="textSecondary" leadStyle={styles.time} leadWidth={styles.timeColumn} metrics={metrics} styles={styles} />
    </TouchableOpacity>
  )
})

interface NowRowProps extends AgendaPart {
  event: CalendarEventData
  today: string
}

/** An event that is on. */
export const NowRow = memo(function NowRow({ event, today, metrics, styles, formatHHmm, onOpen }: NowRowProps) {
  const until = untilText(event, today, formatHHmm)
  return (
    <TouchableOpacity
      style={styles.now}
      onPress={() => onOpen(event)}
      accessibilityRole="button"
      accessibilityLabel={`Now, ${until}: ${cardSentence({ kind: 'now', event }, formatHHmm)}`}
      accessibilityHint="Opens the event"
    >
      <RowParts event={event} lead="Now" leadTone="primaryDark" leadStyle={styles.nowLabel} leadWidth={styles.nowColumn} second={until} metrics={metrics} styles={styles} />
    </TouchableOpacity>
  )
})
