import React, { memo, useSyncExternalStore, type ReactNode } from 'react'
import { View } from 'react-native'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAwayFromHome } from '../../hooks/useTodayAgenda'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { dayKeyForms } from '../../lib/dates'
import type { TodayClock as Clock } from '../../lib/today/clock'
import { HEADER_GAP, moreBelowDate, moreButtonRoom, type TodayMetrics } from '../../lib/today/layout'
import { firstThatFits, textWidth } from '../../lib/today/text-width'
import { MoreButton } from './MoreButton'
import type { TodayStyles } from './styles'
import { TodayRetry } from './TodayRetry'
import { TodayText } from './TodayText'
import { PartBoundary } from '../PartBoundary'
import { useWallForecast, WallWeatherChip, wallChipWidth } from '../weather/WeatherChip'

interface TodayClockProps {
  clock: Clock
  /** The date as VoiceOver reads it. */
  date: string
  showTime: boolean
  styles: TodayStyles
  /** The date as it is written, and the forecast beside or below it: neither is drawn again each minute. */
  children: ReactNode
  weather: ReactNode
  /** The forecast stands on a line below the date. */
  below: boolean
  /** The button to More, on an iPhone. */
  more?: 'beside' | 'below'
}

/**
 * Date and time, one element for VoiceOver. This is one of the two parts of the screen that are drawn each minute (the
 * other is the "Next, in …" card).
 */
export function TodayClock({ clock, date, showTime, styles, children, weather, below, more }: TodayClockProps) {
  const { timezone } = useHousehold()
  const { formatTime } = useTimeFormat()
  const minute = useSyncExternalStore(clock.subscribeMinute, clock.minute)
  const time = formatTime(new Date(minute), { timeZone: timezone })
  const when = (
    <View style={below && more !== 'beside' ? styles.dateBelow : styles.dateBeside} accessible accessibilityRole="header" accessibilityLabel={`${date}, ${time}`}>
      {children}
    </View>
  )
  return (
    <View style={styles.header}>
      <View style={below ? styles.whenBelow : styles.whenBeside}>
        {more === 'beside' ? (
          <View style={styles.dateLine}>
            {when}
            <MoreButton />
          </View>
        ) : (
          when
        )}
        {more === 'below' ? <MoreButton /> : null}
        {weather}
      </View>
      {showTime ? (
        <TodayText style={styles.clock} numberOfLines={1} allowFontScaling={false} maxTextScale={1} accessible={false} accessibilityElementsHidden importantForAccessibility="no">
          {time}
        </TodayText>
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
  /** With the button to More: on an iPhone, where no clock stands. */
  withMore: boolean
}

/** The date, the forecast, and on the wall the time or on an iPhone the button to More (docs/specs/today-screen.md 3.3). */
export const TodayHeader = memo(function TodayHeader({ clock, today, metrics, width, styles, withMore }: TodayHeaderProps) {
  const { formatHHmm } = useTimeFormat()
  const away = useAwayFromHome(clock)
  const showTime = metrics.clockSize > 0
  const forms = dayKeyForms(today)
  // Room for the widest time, so the date does not change its form when the hour gets a second digit.
  const clockWidth = showTime ? HEADER_GAP + Math.max(...['12:30', '22:30'].map((t) => textWidth(formatHHmm(t), metrics.clockSize))) : 0
  // The forecast stands beside the date on the wall, and below it on a phone, in the narrow form and where even the
  // short date would have to shrink to make room.
  const forecast = useWallForecast(clock, today)
  const look = { icon: metrics.size.weatherIcon, text: metrics.size.weather, factor: metrics.factor }
  const weatherWidth = forecast.today ? HEADER_GAP + wallChipWidth(forecast.today, look) : 0
  const more = withMore ? (moreBelowDate(metrics, width, forms[forms.length - 1]!) ? 'below' : 'beside') : undefined
  const below = more !== undefined || (weatherWidth > 0 && (!showTime || width - clockWidth - weatherWidth < textWidth(forms[forms.length - 1]!, metrics.dateSize)))
  const room = width - clockWidth - (below ? 0 : weatherWidth) - (more === 'beside' ? moreButtonRoom(metrics.factor) : 0)
  const text = firstThatFits(forms, metrics.dateSize, room)
  // Large text in a narrow window: beside the clock even the shortest form may need to be smaller, but never cut.
  const fit = metrics.uncut ? 1 : Math.min(1, room / textWidth(text, metrics.dateSize))
  return (
    <TodayClock
      clock={clock}
      date={away && !showTime ? `${forms[0]}, times at home` : forms[0]}
      showTime={showTime}
      styles={styles}
      below={below}
      more={more}
      weather={
        // Its own part: a forecast that cannot be drawn leaves the date and the time.
        <PartBoundary scope="today-weather" Watch={TodayRetry}>
          <WallWeatherChip forecast={forecast} look={look} />
        </PartBoundary>
      }
    >
      <TodayText style={[styles.date, fit < 1 && { fontSize: Math.floor(metrics.dateSize * fit) }]} numberOfLines={metrics.uncut ? undefined : 1} allowFontScaling={false} maxTextScale={1}>
        {text}
      </TodayText>
      {away && !showTime ? (
        <TodayText tone="textSecondary" style={styles.away}>
          Times at home
        </TodayText>
      ) : null}
    </TodayClock>
  )
})
