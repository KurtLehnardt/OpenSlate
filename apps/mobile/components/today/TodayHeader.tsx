import React, { useSyncExternalStore, type ReactNode } from 'react'
import { View } from 'react-native'
import { Text } from '../ui/Text'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAwayFromHome } from '../../hooks/useTodayAgenda'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { dayKeyForms } from '../../lib/dates'
import type { TodayClock as Clock } from '../../lib/today/clock'
import type { TodayMetrics } from '../../lib/today/layout'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import { firstThatFits, textWidth } from '../../lib/today/text-width'
import type { TodayStyles } from './styles'

/** Between the date and the clock (styles.header). */
const HEADER_GAP = 16

interface TodayClockProps {
  clock: Clock
  /** The date as VoiceOver reads it. */
  date: string
  showTime: boolean
  styles: TodayStyles
  /** The date as it is written, and what stands between it and the clock: neither is drawn again each minute. */
  children: ReactNode
  between?: ReactNode
}

/**
 * Date and time, one element for VoiceOver. This is one of the two parts of the screen that are drawn each minute (the
 * other is the "Next, in …" card).
 */
export function TodayClock({ clock, date, showTime, styles, children, between }: TodayClockProps) {
  const { timezone } = useHousehold()
  const { formatTime } = useTimeFormat()
  const minute = useSyncExternalStore(clock.subscribeMinute, clock.minute)
  const time = formatTime(new Date(minute), { timeZone: timezone })
  return (
    <View style={styles.header}>
      <View style={styles.when} accessible accessibilityRole="header" accessibilityLabel={`${date}, ${time}`}>
        {children}
      </View>
      {between}
      {showTime ? (
        <Text style={styles.clock} numberOfLines={1} allowFontScaling={false} maxTextScale={1} accessible={false} accessibilityElementsHidden importantForAccessibility="no">
          {time}
        </Text>
      ) : null}
    </View>
  )
}

interface TodayHeaderProps {
  clock: Clock
  /** The household's day, 'YYYY-MM-DD'. */
  today: string
  metrics: TodayMetrics
  /** The width of the page inside its padding. */
  width: number
  styles: TodayStyles
}

/** The date, and on the wall the time (docs/specs/today-screen.md 3.3). Neither is a button. */
export function TodayHeader({ clock, today, metrics, width, styles }: TodayHeaderProps) {
  const { formatHHmm } = useTimeFormat()
  const away = useAwayFromHome(clock)
  const showTime = metrics.clockSize > 0
  const forms = dayKeyForms(today)
  // Room for the widest time, so the date does not change its form when the hour gets a second digit.
  const clockWidth = showTime ? HEADER_GAP + Math.max(...['12:30', '22:30'].map((t) => textWidth(formatHHmm(t), metrics.clockSize))) : 0
  return (
    <TodayClock clock={clock} date={away && !showTime ? `${forms[0]}, times at home` : forms[0]} showTime={showTime} styles={styles}>
      <Text style={styles.date} numberOfLines={metrics.uncut ? undefined : 1} allowFontScaling={false} maxTextScale={1}>
        {firstThatFits(forms, metrics.dateSize, width - clockWidth)}
      </Text>
      {away && !showTime ? (
        <Text style={styles.away} maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE}>
          Times at home
        </Text>
      ) : null}
    </TodayClock>
  )
}
