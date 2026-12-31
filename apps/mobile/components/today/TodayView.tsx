import React, { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ScrollView, TouchableOpacity, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native'
import { useRouter } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTextSize } from '../ui/Text'
import { useTabContentWidth } from '../../contexts/TabContentWidthContext'
import { isPadDevice } from '../../hooks/useDeviceMode'
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { useClockRuns, useNewTodayClock, useTodayAgenda, type TodayAgenda, type Unread } from '../../hooks/useTodayAgenda'
import { routeForExternalEvent } from '../../lib/external-calendar/providers'
import { isExternalCalendarEvent } from '../../lib/external-calendar/to-calendar-event'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import type { Agenda } from '../../lib/today/agenda'
import type { TodayClock } from '../../lib/today/clock'
import { tileColumnRoom, todayMetrics, totalTextFactor } from '../../lib/today/layout'
import type { TodayTileSettings } from '../../lib/today/settings'
import { firstThatFits } from '../../lib/today/text-width'
import { agendaView, cardKey, CHIPS_KEY, HEADER_KEY, pruneHeights, TILES_KEY, UNREAD_LINE_KEY, type AgendaView } from '../../lib/today/units'
import { footerForms, UNREAD_WORDS, type FooterCounts } from '../../lib/today/words'
import { useAppTheme } from '../../theme'
import { PartBoundary } from '../PartBoundary'
import { AgendaCard } from './AgendaCard'
import { AllDayChips, EventRow, linesOf, NowRow, type AgendaPart } from './AgendaRows'
import { MoreButton } from './MoreButton'
import { RetryingText } from './RetryingText'
import { makeStyles, type TodayStyles } from './styles'
import { TodayHeader } from './TodayHeader'
import { TodayRetry } from './TodayRetry'
import type { ShownTile, TodayTile } from './tile'
import { TodayText } from './TodayText'
import { TodayTiles, useShownTiles } from './TodayTiles'
import { TodayToasts } from './TodayToasts'

/** The bottom tab bar of React Navigation, for the first frame only: after it the screen has been measured. */
const TAB_BAR_HEIGHT = 49

/** Heights by key, gathered from onLayout, of what is in `agenda`. Several reported together draw the screen once. */
function useMeasuredHeights(agenda: Agenda<CalendarEventData> | null): { heights: ReadonlyMap<string, number>; measure: (key: string) => (e: LayoutChangeEvent) => void } {
  const latest = useRef(new Map<string, number>())
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(latest.current)
  const queued = useRef(false)
  useEffect(() => {
    if (agenda) pruneHeights(latest.current, agenda)
  }, [agenda])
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
  /** Which tiles the family wants beside or below the agenda. Without any the agenda has the whole width. */
  tileSettings: TodayTileSettings
  /** The header has the button to More, which has no tab on this device. */
  more: boolean
  /** What stands above the date and scrolls with the page, on an iPhone. */
  above?: ReactNode
}

/** The Today screen: date and time, the household's day and the tiles (docs/specs/today-screen.md). */
export function TodayView({ tileSettings, more, above }: TodayViewProps) {
  const clock = useNewTodayClock()
  const { tiles, leftOut } = useShownTiles(tileSettings, clock)
  // The agenda is read and drawn in a part of its own: what goes wrong there leaves the date and the tiles.
  return (
    <PartBoundary scope="today-agenda" Watch={TodayRetry} fallback={<WithoutAgenda clock={clock} tiles={tiles} more={more} above={above} />}>
      <WithAgenda clock={clock} tiles={tiles} more={more} above={above} leftOut={leftOut} />
    </PartBoundary>
  )
}

interface PageProps {
  clock: TodayClock
  tiles: readonly TodayTile[]
  more: boolean
  above?: ReactNode
}

function WithAgenda({ clock, tiles, more, above, leftOut }: PageProps & { leftOut?: ShownTile['leftOut'] }) {
  const { today, content } = useTodayAgenda(clock, leftOut)
  return <TodayPage clock={clock} tiles={tiles} more={more} above={above} today={today} content={content} />
}

const BROKEN = { state: 'broken' } as const

/** The page with a line where the agenda would be. It reads no event. */
function WithoutAgenda({ clock, tiles, more, above }: PageProps) {
  useClockRuns(clock)
  return <TodayPage clock={clock} tiles={tiles} more={more} above={above} today={useHouseholdToday()} content={BROKEN} />
}

function TodayPage({ clock, tiles, more, above, today, content }: PageProps & { today: string; content: TodayAgenda | typeof BROKEN }) {
  const router = useRouter()
  const { colors } = useAppTheme()
  const { formatHHmm } = useTimeFormat()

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
    // An iPhone on its side has the Dynamic Island at one of them; beside the rail there is nothing to keep clear of.
    width: tabWidth - (beside ? 0 : insets.left + insets.right),
    height: window.height - insets.top - (beside ? 0 : TAB_BAR_HEIGHT + insets.bottom),
  }

  const { factorFor, spacing } = useTextSize()
  const factor = totalTextFactor(factorFor({ maxFontSizeMultiplier: MAX_TOTAL_TEXT_SCALE }), window.fontScale)
  const metrics = useMemo(
    () => todayMetrics({ width, height, factor, spacing, isPad: isPadDevice(), times: [formatHHmm('10:30'), formatHHmm('22:30')] }),
    [width, height, factor, spacing, formatHHmm]
  )
  const styles = useMemo(() => makeStyles(colors, metrics), [colors, metrics])

  const agenda = content.state === 'ready' ? content.agenda : null
  const unread = content.state === 'ready' ? content.unread : null
  const { heights, measure } = useMeasuredHeights(agenda)
  const wide = metrics.form === 'wide'
  // With the rail nothing keeps the page clear of the home indicator.
  const bottom = beside ? Math.max(metrics.bottom, insets.bottom) : metrics.bottom
  const pageWidth = width - 2 * metrics.side
  const hasTiles = tiles.length > 0
  const agendaWidth = wide && hasTiles ? pageWidth - metrics.columnGap - metrics.tileColumn : pageWidth
  const footer = metrics.footerHeight + 1
  const tilesHeight = hasTiles ? (heights.get(TILES_KEY) ?? 0) : 0
  const tilesBelow = !wide && hasTiles ? tilesHeight + metrics.gap : 0
  // Higher than planned with the forecast on a line below the date, and by what stands above it.
  const headerHeight = heights.get(HEADER_KEY) ?? metrics.headerHeight
  const available = height - metrics.top - headerHeight - metrics.gap - metrics.gap - footer - tilesBelow - bottom

  const isUnread = unread !== null
  const view = useMemo(
    () => agenda && agendaView({ agenda, metrics, width: agendaWidth, available, measured: heights, withTiles: hasTiles, unread: isUnread, formatHHmm }),
    [agenda, metrics, agendaWidth, available, heights, hasTiles, isUnread, formatHHmm]
  )
  const scroll = view ? view.scroll : metrics.form === 'narrow' || above !== undefined
  // Tiles beside the agenda that are higher than the screen leaves them make the page scroll, so that none is cut. The
  // agenda keeps the height of the screen, and its footer stays where it was.
  const tall = tileColumnRoom({ ...metrics, headerHeight }, height, bottom, tilesHeight)
  const over = !scroll && wide ? tall.over : 0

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

  const column = hasTiles ? (
    <View onLayout={measure(TILES_KEY)}>
      <TodayTiles tiles={tiles} clock={clock} today={today} metrics={metrics} width={wide ? metrics.tileColumn : pageWidth} />
    </View>
  ) : null
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }} onLayout={onLayout}>
      <TodayToasts>
        <ScrollView
          testID="today-page"
          style={{ flex: 1 }}
          scrollEnabled={scroll || over > 0}
          contentContainerStyle={[
            { paddingTop: metrics.top, paddingBottom: bottom, paddingHorizontal: metrics.side, gap: metrics.gap },
            // Exactly the screen, so the footer stands at its lower edge; a page that scrolls is as high as it is.
            !scroll && { height: height + over },
          ]}
        >
          <View onLayout={measure(HEADER_KEY)}>
            {above === undefined ? null : (
              // From edge to edge, with the page's own space below it: without a card this takes no room.
              <View style={{ marginTop: -metrics.top, marginHorizontal: -metrics.side, paddingBottom: metrics.top }}>{above}</View>
            )}
            <PartBoundary scope="today-header" Watch={TodayRetry} fallback={<WithoutHeader styles={styles} more={more} />}>
              <TodayHeader clock={clock} today={today} metrics={metrics} width={pageWidth} styles={styles} withMore={more} />
            </PartBoundary>
          </View>
          <View style={[{ flexDirection: 'row', gap: metrics.columnGap }, !scroll && { flex: 1 }]}>
            <View style={[{ flex: 1, gap: metrics.gap }, over > 0 && { maxHeight: tall.room }]}>
              {agenda && view ? (
                <AgendaRegion agenda={agenda} view={view} unread={unread} clock={clock} part={part} measure={measure} onOpenDay={onOpenDay} width={agendaWidth} />
              ) : content.state === 'failed' ? (
                <Failed part={part} unread={content} />
              ) : content.state === 'loading' ? (
                <Waiting part={part} />
              ) : content.state === 'broken' ? (
                <View style={styles.message}>
                  <TodayText style={styles.messageText}>The calendar could not be shown.</TodayText>
                </View>
              ) : null}
            </View>
            {column && wide ? <View style={{ width: metrics.tileColumn }}>{column}</View> : null}
          </View>
          {wide ? null : column}
        </ScrollView>
      </TodayToasts>
    </View>
  )
}

/** The button to More stays: there is no other way to the settings. */
function WithoutHeader({ styles, more }: { styles: TodayStyles; more: boolean }) {
  return (
    <>
      <TodayText style={styles.messageText}>The date could not be shown.</TodayText>
      {more ? <MoreButton /> : null}
    </>
  )
}

interface AgendaRegionProps {
  agenda: Agenda<CalendarEventData>
  view: AgendaView<CalendarEventData>
  unread: Unread | null
  clock: TodayClock
  part: AgendaPart
  measure: (key: string) => (e: LayoutChangeEvent) => void
  onOpenDay: () => void
  width: number
}

/** Drawn again only when something in it changes: not when a calendar is read again and still fails, for example. */
const AgendaRegion = memo(function AgendaRegion({ agenda, view, unread, clock, part, measure, onOpenDay, width }: AgendaRegionProps) {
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
        <View onLayout={measure(cardKey(agenda, unread !== null))}>
          {unread && view.unread === 'card' ? (
            <Failed part={part} unread={unread} />
          ) : (
            <AgendaCard {...part} card={card} clock={clock} today={today} hasAllDay={allDay.length > 0} />
          )}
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
      {unread && view.unread === 'line' ? (
        <View style={styles.unreadLine} onLayout={measure(UNREAD_LINE_KEY)}>
          <View style={styles.unreadWords}>
            <RetryingText tone="textSecondary" style={styles.unreadText} words={UNREAD_WORDS.some} again={UNREAD_WORDS.again} retrying={unread.retrying} />
          </View>
          <TryAgain styles={styles} style={styles.plainButton} unread={unread} />
        </View>
      ) : null}
      <AgendaFooter part={part} counts={view.footer} width={width} onPress={onOpenDay} />
    </>
  )
})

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

/** Stays where it is while it reads, so that nothing moves. */
function TryAgain({ styles, style = styles.button, unread: { retry, retrying } }: { styles: TodayStyles; style?: object; unread: Unread }) {
  return (
    <TouchableOpacity
      style={style}
      onPress={retry}
      disabled={retrying}
      accessibilityRole="button"
      accessibilityLabel="Try again"
      accessibilityState={{ disabled: retrying, busy: retrying }}
    >
      <TodayText tone="primaryDark" style={styles.buttonText}>
        Try again
      </TodayText>
    </TouchableOpacity>
  )
}

/** The calendar could not be read: in place of the whole agenda, or of a card that would say that the day is free. */
function Failed({ part: { styles }, unread }: { part: AgendaPart; unread: Unread }) {
  return (
    <View style={styles.message}>
      <View>
        <RetryingText style={styles.messageText} words={UNREAD_WORDS.all} again={UNREAD_WORDS.again} retrying={unread.retrying} />
      </View>
      <TryAgain styles={styles} unread={unread} />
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
