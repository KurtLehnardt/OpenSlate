import React, { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { ScrollView, TouchableOpacity, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native'
import { useRouter } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTextSize } from '../ui/Text'
import { useTabContentWidth } from '../../contexts/TabContentWidthContext'
import { isPadDevice } from '../../hooks/useDeviceMode'
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useTodayAgenda } from '../../hooks/useTodayAgenda'
import { routeForExternalEvent } from '../../lib/external-calendar/providers'
import { isExternalCalendarEvent } from '../../lib/external-calendar/to-calendar-event'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import type { Agenda } from '../../lib/today/agenda'
import type { TodayClock } from '../../lib/today/clock'
import { todayMetrics, totalTextFactor } from '../../lib/today/layout'
import { firstThatFits } from '../../lib/today/text-width'
import { agendaView, cardKey, CHIPS_KEY, type AgendaView } from '../../lib/today/units'
import { footerForms, type FooterCounts } from '../../lib/today/words'
import { useAppTheme } from '../../theme'
import { AgendaCard } from './AgendaCard'
import { AllDayChips, EventRow, linesOf, NowRow, type AgendaPart } from './AgendaRows'
import { makeStyles } from './styles'
import { TodayHeader } from './TodayHeader'
import { TodayText } from './TodayText'

/** The bottom tab bar of React Navigation, for the first frame only: after it the screen has been measured. */
const TAB_BAR_HEIGHT = 49

/** Heights by key, gathered from onLayout. Several reported together draw the screen once. */
function useMeasuredHeights(): { heights: ReadonlyMap<string, number>; measure: (key: string) => (e: LayoutChangeEvent) => void } {
  const latest = useRef(new Map<string, number>())
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(latest.current)
  const queued = useRef(false)
  const measure = useCallback(
    (key: string) => (e: LayoutChangeEvent) => {
      const { height } = e.nativeEvent.layout
      if (latest.current.get(key) === height) return
      latest.current.set(key, height)
      if (queued.current) return
      queued.current = true
      queueMicrotask(() => {
        queued.current = false
        setHeights(new Map(latest.current))
      })
    },
    []
  )
  return { heights, measure }
}

interface TodayViewProps {
  /** The tiles beside or below the agenda. Without them the agenda has the whole width. */
  tiles?: ReactNode
}

/** The Today screen: date and time, and the household's day (docs/specs/today-screen.md). */
export function TodayView({ tiles }: TodayViewProps) {
  const router = useRouter()
  const { colors } = useAppTheme()
  const { formatHHmm } = useTimeFormat()
  const { clock, today, content } = useTodayAgenda()

  // The size of the content: beside the rail, or above the tab bar.
  const window = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const tabWidth = useTabContentWidth() ?? window.width
  const beside = tabWidth < window.width
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null)
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setMeasured((was) => (was?.width === width && was.height === height ? was : { width, height }))
  }, [])
  const { width, height } = measured ?? {
    width: tabWidth,
    height: window.height - insets.top - (beside ? 0 : TAB_BAR_HEIGHT + insets.bottom),
  }

  const { factorFor, spacing } = useTextSize()
  const factor = totalTextFactor(factorFor({ maxFontSizeMultiplier: MAX_TOTAL_TEXT_SCALE }), window.fontScale)
  const metrics = useMemo(
    () => todayMetrics({ width, height, factor, spacing, isPad: isPadDevice(), times: [formatHHmm('10:30'), formatHHmm('22:30')] }),
    [width, height, factor, spacing, formatHHmm]
  )
  const styles = useMemo(() => makeStyles(colors, metrics), [colors, metrics])

  const { heights, measure } = useMeasuredHeights()
  const wide = metrics.form === 'wide'
  // With the rail nothing keeps the page clear of the home indicator.
  const bottom = beside ? Math.max(metrics.bottom, insets.bottom) : metrics.bottom
  const pageWidth = width - 2 * metrics.side
  const agendaWidth = wide && tiles ? pageWidth - metrics.columnGap - metrics.tileColumn : pageWidth
  const footer = metrics.footerHeight + 1
  const tilesBelow = !wide && tiles ? (heights.get('tiles') ?? 0) + metrics.gap : 0
  const available = height - metrics.top - metrics.headerHeight - metrics.gap - metrics.gap - footer - tilesBelow - bottom

  const agenda = content.state === 'ready' ? content.agenda : null
  const view = useMemo(
    () => agenda && agendaView({ agenda, metrics, width: agendaWidth, available, measured: heights, withTiles: !!tiles, formatHHmm }),
    [agenda, metrics, agendaWidth, available, heights, tiles, formatHHmm]
  )
  const scroll = view ? view.scroll : metrics.form === 'narrow'

  const onOpen = useCallback(
    (event: CalendarEventData & { external?: unknown }) => {
      // As on the calendar: each source says which screen opens its events.
      const route = isExternalCalendarEvent(event) ? routeForExternalEvent(event.external) : `/event/${event.id}`
      if (route) router.push(route as never)
    },
    [router]
  )
  // `navigate` switches the tab, because this screen is one. From a screen pushed over the tabs it would put a second set
  // of tabs on top: use router.dismissTo there.
  const onOpenDay = useCallback(() => router.navigate(`/(tabs)/calendar?day=${today}` as never), [router, today])
  const part = useMemo((): AgendaPart => ({ metrics, styles, formatHHmm, onOpen }), [metrics, styles, formatHHmm, onOpen])

  const below = tiles && !wide ? <View onLayout={measure('tiles')}>{tiles}</View> : null
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }} onLayout={onLayout}>
      <ScrollView
        style={{ flex: 1 }}
        scrollEnabled={scroll}
        contentContainerStyle={[
          { paddingTop: metrics.top, paddingBottom: bottom, paddingHorizontal: metrics.side, gap: metrics.gap },
          // Exactly the screen, so the footer stands at its lower edge; a page that scrolls is as high as it is.
          !scroll && { height },
        ]}
      >
        <TodayHeader clock={clock} today={today} metrics={metrics} width={pageWidth} styles={styles} />
        <View style={[{ flexDirection: 'row', gap: metrics.columnGap }, !scroll && { flex: 1 }]}>
          <View style={{ flex: 1, gap: metrics.gap }}>
            {agenda && view ? (
              <AgendaRegion agenda={agenda} view={view} clock={clock} part={part} measure={measure} onOpenDay={onOpenDay} width={agendaWidth} />
            ) : content.state === 'failed' ? (
              <Failed part={part} retry={content.retry} />
            ) : content.state === 'loading' ? (
              <Waiting part={part} />
            ) : null}
          </View>
          {tiles && wide ? <View style={{ width: metrics.tileColumn, gap: metrics.tileGap }}>{tiles}</View> : null}
        </View>
        {below}
      </ScrollView>
    </View>
  )
}

interface AgendaRegionProps {
  agenda: Agenda<CalendarEventData>
  view: AgendaView<CalendarEventData>
  clock: TodayClock
  part: AgendaPart
  measure: (key: string) => (e: LayoutChangeEvent) => void
  onOpenDay: () => void
  width: number
}

function AgendaRegion({ agenda, view, clock, part, measure, onOpenDay, width }: AgendaRegionProps) {
  const { styles, metrics } = part
  const { today, allDay, card } = agenda
  return (
    <>
      <View style={[styles.agenda, !view.scroll && { flex: 1, overflow: 'hidden' }]}>
        {allDay.length > 0 ? (
          <View onLayout={measure(CHIPS_KEY)}>
            <AllDayChips {...part} allDay={allDay} onOpenDay={onOpenDay} />
          </View>
        ) : null}
        {view.running.map(({ key, event }) => (
          <View key={key} onLayout={measure(key)}>
            <NowRow {...part} event={event} today={today} />
          </View>
        ))}
        <View onLayout={measure(cardKey(agenda))}>
          <AgendaCard {...part} card={card} clock={clock} today={today} hasAllDay={allDay.length > 0} />
        </View>
        {view.rows.length > 0 ? (
          <View>
            {view.rows.map(({ key, event, allDay: whole, heading }, i) => {
              // Drawn to be measured, not to be seen: half a row is never shown.
              const hidden = i >= view.shown
              return (
                <View
                  key={key}
                  onLayout={measure(key)}
                  style={hidden && styles.hidden}
                  pointerEvents={hidden ? 'none' : 'auto'}
                  accessibilityElementsHidden={hidden}
                  importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
                >
                  {heading ? (
                    <TodayText tone="textSecondary" style={styles.dayName} accessibilityRole="header" numberOfLines={linesOf(metrics, 1)}>
                      {heading}
                    </TodayText>
                  ) : null}
                  <EventRow {...part} event={event} allDay={whole} />
                </View>
              )
            })}
          </View>
        ) : null}
      </View>
      <AgendaFooter part={part} counts={view.footer} width={width} onPress={onOpenDay} />
    </>
  )
}

/** Room for the chevron and the gap before it. */
const CHEVRON_ROOM = 40

function AgendaFooter({ part, counts, width, onPress }: { part: AgendaPart; counts: FooterCounts; width: number; onPress: () => void }) {
  const { styles, metrics } = part
  const { colors } = useAppTheme()
  const forms = footerForms(counts, metrics.form === 'narrow')
  return (
    <TouchableOpacity style={styles.footer} onPress={onPress} accessibilityRole="button" accessibilityLabel={forms[0]} accessibilityHint="Opens the calendar">
      <TodayText tone="primaryDark" style={styles.footerText} numberOfLines={linesOf(metrics, 1)}>
        {firstThatFits(forms, metrics.size.footer * metrics.factor, width - CHEVRON_ROOM)}
      </TodayText>
      <MaterialCommunityIcons
        name="chevron-right"
        size={28}
        color={colors.primaryDark}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </TouchableOpacity>
  )
}

/** The calendar could not be read. */
function Failed({ part: { styles }, retry }: { part: AgendaPart; retry: () => void }) {
  return (
    <View style={styles.message}>
      <TodayText style={styles.messageText}>
        Could not load the calendar
      </TodayText>
      <TouchableOpacity style={styles.button} onPress={retry} accessibilityRole="button" accessibilityLabel="Try again">
        <TodayText tone="primaryDark" style={styles.buttonText}>
          Try again
        </TodayText>
      </TouchableOpacity>
    </View>
  )
}

/** A quiet shape where the card will be, for reading that takes longer than a moment. */
function Waiting({ part: { styles, metrics } }: { part: AgendaPart }) {
  return (
    <View accessible accessibilityLabel="Loading the calendar">
      <View style={[styles.waiting, { height: metrics.calm.icon + 2 * metrics.calm.padding + metrics.calm.gap + metrics.size.cardTitle }]} />
    </View>
  )
}
