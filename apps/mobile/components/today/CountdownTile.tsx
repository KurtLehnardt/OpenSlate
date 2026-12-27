/**
 * How long until the days that the family counts down to (docs/specs/today-screen.md 3.3, 4). The countdowns are the
 * calendar's (lib/countdowns.ts), without what has ended today, and each opens its event. No tile while there is
 * nothing to count. It does not depend on "Always show countdowns", which is about the calendar.
 */
import React, { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useCountdownsAt } from '../../hooks/useCountdowns'
import { countdownWords, type Countdown } from '../../lib/countdowns'
import { householdDateKey } from '../../lib/dates'
import { usableZone } from '../../lib/taskDay'
import type { TodayClock } from '../../lib/today/clock'
import { ROW_GAP, TILE_EDGE, type TodayMetrics } from '../../lib/today/layout'
import { textWidth } from '../../lib/today/text-width'
import type { ShownTile, TileProps, TodayTile } from './tile'
import { TileCard, TileHeading, tileText, TileUnread, useTileRead } from './TileCard'
import { TodayText } from './TodayText'

const LABEL = 'Countdowns'
const SHOWN = {}
/** As many as the tile ever shows: fewer where the chores need the room. */
const MOST = 2
const MANY_PEOPLE = 4

/**
 * The countdowns by the screen's clock. They are worked out again when the household's day changes and when one of
 * today's ends, not each minute, and no timer of their own is set.
 */
function useTodayCountdowns(clock: TodayClock, limit: number, enabled: boolean) {
  const { timezone } = useHousehold()
  const [endsAt, setEndsAt] = useState<number | null>(null)
  const mark = useSyncExternalStore(clock.subscribeMinute, () => {
    if (!enabled) return ''
    const at = new Date(clock.minute())
    // changes(): also goes up when the device's clock is set back.
    return `${householdDateKey(at, usableZone(at, timezone))} ${clock.changes()} ${endsAt !== null && at.getTime() >= endsAt}`
  })
  const now = useMemo(() => new Date(), [mark, timezone])
  const read = useCountdownsAt(now, { limit, enabled, upcomingOnly: true })
  useEffect(() => setEndsAt(read.endsAt), [read.endsAt])
  return read
}

/** None until they are read: a tile must not appear and go again. One that could not be read says so. */
function useCountdownTile(on: boolean, clock: TodayClock): ShownTile | null {
  const { items, query } = useTodayCountdowns(clock, MOST, on)
  const failed = query.data === undefined && query.errorUpdateCount > 0
  return on && (items.length > 0 || failed) ? SHOWN : null
}

interface RowProps {
  countdown: Countdown
  metrics: TodayMetrics
  /** The room for the title and the days. */
  width: number
  onOpen: (id: string) => void
}

/** The title and the days left; with large text in a narrow tile the days stand below, so that the title keeps its line. */
function CountdownRow({ countdown, metrics, width, onOpen }: RowProps) {
  const { size, factor, uncut } = metrics
  const words = countdownWords(countdown)
  const below = textWidth(words, size.countdownDays) * factor > width / 2
  return (
    <TouchableOpacity
      style={[below ? styles.stacked : styles.row, { minHeight: metrics.countdownRow }]}
      onPress={() => onOpen(countdown.id)}
      accessibilityRole="button"
      accessibilityLabel={`Countdown: ${countdown.title}, ${words}`}
      accessibilityHint="Opens the event"
    >
      <TodayText style={[tileText(size.countdownTitle), !below && styles.title]} numberOfLines={uncut ? undefined : 1}>
        {countdown.title}
      </TodayText>
      <TodayText style={[tileText(size.countdownDays), styles.days]}>{words}</TodayText>
    </TouchableOpacity>
  )
}

function CountdownTileView({ clock, metrics, width }: TileProps) {
  const router = useRouter()
  const { members } = useHousehold()
  const limit = metrics.form === 'medium' || members.length > MANY_PEOPLE ? 1 : MOST
  const { items, query } = useTodayCountdowns(clock, limit, true)
  const read = useTileRead([query])
  const inner = width - 2 * (metrics.tile.paddingHorizontal + TILE_EDGE.border)
  const open = (id: string) => router.push(`/event/${id}` as never)
  return (
    <TileCard metrics={metrics}>
      <TileHeading metrics={metrics} icon="calendar-star" label={LABEL} />
      {items.length === 0 && read.failed ? (
        <TileUnread metrics={metrics} what="countdowns" read={read} />
      ) : (
        <View>
          {items.map((countdown) => (
            <CountdownRow key={countdown.id} countdown={countdown} metrics={metrics} width={inner} onOpen={open} />
          ))}
        </View>
      )}
    </TileCard>
  )
}

export const countdownTile: TodayTile = { name: 'countdowns', label: LABEL, column: 'right', useTile: useCountdownTile, Tile: memo(CountdownTileView) }

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: ROW_GAP },
  stacked: { alignItems: 'flex-start', justifyContent: 'center' },
  title: { flex: 1 },
  days: { fontWeight: '700' },
})
