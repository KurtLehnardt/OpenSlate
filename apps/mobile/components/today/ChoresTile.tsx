/**
 * Who still has chores (docs/specs/today-screen.md 3.3 to 3.5, 4). It shows progress and opens the chore wall; nothing
 * is ticked off here, so that the rules for who did a chore, the PIN and Undo stay on the wall. The counts are the
 * wall's (lib/today/chores.ts).
 */
import React, { memo, useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { useRouter } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useTasksQuery, type TaskWithCompletions } from '../../hooks/queries/useTasksQuery'
import { useImpatient } from '../../hooks/useTodayAgenda'
import { memberInitial } from '../../lib/member-avatar'
import type { WallColumn } from '../../lib/task-wall'
import { CHORE_GAP, choreColumns, choreCount, choreRows, choreWallHref, inPairs } from '../../lib/today/chores'
import { TILE_EDGE, type TodayMetrics } from '../../lib/today/layout'
import { MIN_TAP_TARGET, readableOnLoose, useAppTheme } from '../../theme'
import { MemberAvatar } from '../household/MemberAvatar'
import { ProgressBar } from '../tasks/MemberProgress'
import type { ShownTile, TileProps, TodayTile } from './tile'
import { TileCard, TileHeading, TileOpen, tileText, TileUnread, TileWaiting, useTileRead } from './TileCard'
import { TodayText } from './TodayText'

const LABEL = 'Chores'
const NONE_TODAY = 'No chores today'
const HINT = 'Opens the chore wall'
const SHOWN = {}
const howMany = (tasks: TaskWithCompletions[]) => tasks.length

/** No tile for a household without any chore. Until that is known, none for a moment, so that it does not flash. */
function useChoresTile(on: boolean): ShownTile | null {
  const tasks = useTasksQuery({ enabled: on, keepPrevious: true, select: howMany })
  const unread = tasks.data === undefined
  const failed = tasks.errorUpdateCount > 0
  const impatient = useImpatient(on && unread && !failed)
  if (!on) return null
  return (unread ? failed || impatient : tasks.data! > 0) ? SHOWN : null
}

/** What says a row's person without words; the words around it are what VoiceOver reads. */
function Face({ column, size }: { column: WallColumn<TaskWithCompletions>; size: number }) {
  const { colors } = useAppTheme()
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {column.memberId === null ? (
        <View style={[styles.anyone, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surfaceSecondary }]}>
          <MaterialCommunityIcons name="account-group" size={Math.round(size * 0.66)} color={colors.textPrimary} />
        </View>
      ) : (
        <MemberAvatar
          avatar={column.avatar_url}
          initial={memberInitial(column.name)}
          size={size}
          fill={column.color ?? colors.textTertiary}
          textColor={readableOnLoose(column.color, colors.textOnAccent)}
          textStyle={[styles.initial, { fontSize: Math.round(size * 0.45) }]}
          fixed
        />
      )}
    </View>
  )
}

function Count({ column, size, factor }: { column: { done: number; total: number }; size: number; factor: number }) {
  const { colors } = useAppTheme()
  const { all, text } = choreCount(column)
  return (
    <View style={styles.count}>
      {all ? <MaterialCommunityIcons name="check" size={Math.round(size * factor)} color={colors.successText} /> : null}
      <TodayText tone={all ? 'successText' : 'textPrimary'} style={[tileText(size), styles.strong]}>
        {text}
      </TodayText>
    </View>
  )
}

/** One person: avatar, name, bar and count; in two columns the name above the count. */
function ChoreRow({ column, pair, metrics, onPress }: { column: WallColumn<TaskWithCompletions>; pair: boolean; metrics: TodayMetrics; onPress: () => void }) {
  const { size, factor, chore } = metrics
  const count = <Count column={column} size={pair ? size.chorePairCount : size.choreCount} factor={factor} />
  return (
    <TouchableOpacity
      style={[styles.row, { minHeight: pair ? chore.pairRow : chore.row }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={column.a11yLabel}
      accessibilityHint={HINT}
    >
      <Face column={column} size={metrics.avatar} />
      <View style={styles.words}>
        <TodayText style={[tileText(pair ? size.chorePair : size.choreName), styles.strong]} numberOfLines={1}>
          {column.name}
        </TodayText>
        {pair ? (
          count
        ) : (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ProgressBar progress={{ ...column, memberId: column.id }} height={chore.bar} />
          </View>
        )}
      </View>
      {pair ? null : count}
    </TouchableOpacity>
  )
}

function ChoresTileView({ today, metrics, width }: TileProps) {
  const router = useRouter()
  const { members, timezone } = useHousehold()
  const tasks = useTasksQuery({ keepPrevious: true })
  const read = useTileRead([tasks])
  // `today` and the zone are what a new day or a moved household changes; the wall counts the same way.
  const columns = useMemo(
    () => tasks.data && choreColumns(tasks.data, members, timezone, today, new Date()),
    [tasks.data, members, timezone, today]
  )
  const open = (columnId?: string) => router.navigate(choreWallHref(columnId) as never)
  const heading = <TileHeading metrics={metrics} icon="checkbox-marked-circle-outline" label={LABEL} />

  // People that were read are shown even when a later read failed; "No chores today" is not.
  if (!columns?.length) {
    return (
      <TileCard metrics={metrics}>
        {heading}
        {read.failed ? (
          <TileUnread metrics={metrics} what="chores" read={read} />
        ) : !columns ? (
          <TileWaiting metrics={metrics} what="chores" />
        ) : (
          <TileOpen metrics={metrics} label={NONE_TODAY} hint={HINT} onPress={() => open()}>
            <TodayText style={[tileText(metrics.size.message), styles.strong]}>{NONE_TODAY}</TodayText>
          </TileOpen>
        )}
      </TileCard>
    )
  }

  const { shown, hidden } = choreRows(columns)
  const pair = inPairs(metrics, width, shown)
  const rows = shown.map((column) => <ChoreRow key={column.id} column={column} pair={pair} metrics={metrics} onPress={() => open(column.id)} />)
  if (hidden.length > 0) {
    rows.push(
      <TouchableOpacity
        key="more"
        style={[styles.more, { minHeight: pair ? metrics.chore.pairRow : metrics.chore.row }]}
        onPress={() => open(hidden[0].id)}
        accessibilityRole="button"
        accessibilityLabel={`${hidden.length} more. ${hidden.map((c) => c.a11yLabel).join('. ')}`}
        accessibilityHint={HINT}
      >
        <TodayText tone="primaryDark" style={[tileText(metrics.size.message), styles.strong]}>{`+${hidden.length} more`}</TodayText>
      </TouchableOpacity>
    )
  }
  const half = Math.ceil(rows.length / 2)
  return (
    <TileCard metrics={metrics}>
      {heading}
      {pair ? (
        <View style={[styles.pairs, { gap: metrics.tileGap }]}>
          <View style={styles.words}>{rows.slice(0, half)}</View>
          <View style={styles.words}>{rows.slice(half)}</View>
        </View>
      ) : (
        <View>{rows}</View>
      )}
    </TileCard>
  )
}

export const choresTile: TodayTile = { name: 'chores', label: LABEL, column: 'left', useTile: useChoresTile, Tile: memo(ChoresTileView) }

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: CHORE_GAP, minWidth: MIN_TAP_TARGET },
  words: { flex: 1 },
  pairs: { flexDirection: 'row', alignItems: 'flex-start' },
  count: { flexDirection: 'row', alignItems: 'center', gap: TILE_EDGE.iconGap },
  anyone: { alignItems: 'center', justifyContent: 'center' },
  initial: { fontWeight: '700' },
  strong: { fontWeight: '600' },
  more: { justifyContent: 'center', alignItems: 'flex-start' },
})
