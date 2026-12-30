import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, FlatList, TouchableOpacity, StyleSheet, RefreshControl, ScrollView } from 'react-native';
import { Text } from '../../../components/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLayoutWidth } from '../../../hooks/useLayoutWidth';
import { breakpoint, getColumns, maxContentWidth, sidePadding } from '../../../lib/layout';
import { useContentStyle } from '../../../components/layout/ScreenContainer';
import { useTasksQuery, useStarBalances } from '../../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../../contexts/HouseholdContext';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { RewardsView } from '../../../components/rewards/RewardsView';
import {
  SEGMENTS,
  buildStarChips,
  chipA11yLabel,
  chipBalanceLabel,
  emptyTasksCopy,
  hasActiveFilter,
  categoryKey,
  filterTasks,
  parseSegment,
  resolveMemberFilter,
  selectFilter,
  toggleMemberChip,
  type TaskFilter,
  type TasksSegment,
} from '../../../lib/tasks-segment';
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../../theme';
import { TaskCard, TASK_CARD_SHADOW_BLEED } from '../../../components/tasks/TaskCard';
import { MemberProgress } from '../../../components/tasks/MemberProgress';
import { TasksWallView } from '../../../components/tasks/TasksWallView';
import { useBoardClock } from '../../../hooks/useBoardClock';
import {
  DEFAULT_BOARD_SCOPE,
  boardProgress,
  buildBoard,
  emptyNowCopy,
  scopeLabel,
  upcomingDueTimes,
  type BoardScope,
} from '../../../lib/task-board';
import { MarkDoneForSheet } from '../../../components/tasks/MarkDoneForSheet';
import { TaskForm } from '../../../components/tasks/TaskForm';
import { TaskGroupHeader } from '../../../components/tasks/TaskGroupHeader';
import { useCollapsedTaskGroups } from '../../../hooks/useCollapsedTaskGroups';
import {
  buildTaskListRows,
  groupTasksByCategory,
  categoryFilterOptions,
  type TaskListRow,
} from '../../../lib/tasks-group';
import type { TaskWithCompletions } from '../../../hooks/queries/useTasksQuery';
import { isPadDevice, useDeviceMode } from '../../../hooks/useDeviceMode';
import { useCompletionUndo } from '../../../hooks/useCompletionUndo';
import { useOnReturnHome } from '../../../hooks/useReturnHome';
import { useTodayShownNow } from '../../../hooks/useTodaySettings';
import { PantryToast } from '../../../components/pantry/PantryToast';
import { AlwaysCountdownBand } from '../../../components/calendar/CountdownBand';
import { DeviceModeNotice } from '../../../components/tasks/DeviceModeNotice';
import { MemberMark } from '../../../components/household/MemberAvatar';
import { CelebrationScope } from '../../../components/tasks/CelebrationScope';

/** Minimum task card width; more columns appear as the screen widens. */
const MIN_CARD_WIDTH = 340;
/** Space between grid columns. */
const COLUMN_GAP = 12;

/** A wall that a link opened: ?wall=1&member=<column>&from=today, as the Today screen's chore tile sends it. */
interface WallLink {
  /** The column to bring into view; a new object for each link. */
  focus: { memberId?: string };
  /** Opened from Today: it shows all chores, the ones counted there, apart from the list's choice. */
  scope?: BoardScope;
  /** Exit leads back to Today. */
  back?: boolean;
}

export default function TasksScreen() {
  const { data: tasks, isLoading, refetch } = useTasksQuery();
  const { household, currentMember, members, timezone } = useHousehold();
  const { data: balances } = useStarBalances();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [filterState, setFilterState] = useState<{ filter: TaskFilter; memberId: string | null }>({
    filter: 'all',
    memberId: null,
  });
  const { filter } = filterState;
  // Segment lives in component state: the tab screen stays mounted, so the
  // choice survives switching tabs for the session. A ?segment= param (deep
  // link, notification tap) sets it, then is cleared so that the same link
  // works again later.
  const router = useRouter();
  // The screen's own setParams: router.setParams fails for a link that starts the app, before the navigation is ready.
  const navigation = useNavigation();
  const { segment: segmentParam, wall: wallParam, member: memberParam, from: fromParam } =
    useLocalSearchParams<{ segment?: string; wall?: string; member?: string; from?: string }>();
  // Wall display (issue #166): a full-screen board over the list. The list
  // stays mounted underneath (hidden), so its filters and scroll survive.
  const [wall, setWall] = useState(false);
  const [wallLink, setWallLink] = useState<WallLink | null>(null);
  const [segment, setSegment] = useState<TasksSegment>(() => parseSegment(segmentParam));
  useEffect(() => {
    if (segmentParam === undefined) return;
    setSegment(parseSegment(segmentParam));
    // A deep link to a segment leaves the wall display (it sits over both).
    setWall(false);
    setWallLink(null);
    navigation.setParams({ segment: undefined } as never);
  }, [segmentParam, navigation]);
  // Read once and cleared, like ?segment=: coming back to the tab does not open the wall again.
  useEffect(() => {
    if (wallParam === undefined && memberParam === undefined && fromParam === undefined) return;
    if (wallParam === '1') {
      setWall(true);
      const fromToday = fromParam === 'today';
      setWallLink({ focus: { memberId: memberParam }, scope: fromToday ? 'all' : undefined, back: fromToday });
    }
    navigation.setParams({ wall: undefined, member: undefined, from: undefined } as never);
  }, [wallParam, memberParam, fromParam, navigation]);
  // Who comes by the Tasks tab itself is not on the way from Today any more: Exit then leads to the list.
  useEffect(
    () => navigation.addListener('tabPress' as never, () => setWallLink((link) => (link?.back ? { ...link, back: false } : link))),
    [navigation]
  );
  const memberFilter = resolveMemberFilter(filterState.memberId, members.map((m) => m.id));
  const activeFilters = useMemo(() => ({ filter, memberId: memberFilter }), [filter, memberFilter]);
  const starChips = useMemo(
    () => buildStarChips(members, balances, currentMember?.id),
    [members, balances, currentMember?.id]
  );
  const [showForm, setShowForm] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskWithCompletions | null>(null);
  // Shared family display (issue #366): a completion from the wall or "Who did it?" shows Undo; an
  // install from before the setting gets a one-time notice about its default.
  const { shared, mode: deviceMode, notice: deviceModeNotice, acknowledgeNotice } = useDeviceMode();
  const { toast, dismiss: dismissToast, onCompleted } = useCompletionUndo();
  const onCompletedShared = shared ? onCompleted : undefined;
  // The Undo toast belongs to the chores: it goes when Rewards is opened (a reward redeemed with stars Undo
  // would take back is refused anyway, tasks.undoCompletion).
  useEffect(() => {
    dismissToast();
  }, [segment, dismissToast]);
  // The task "Mark done for…" is open for (issue #202); null while closed. Only
  // the id is kept: the sheet reads the live task from the query, so a
  // completion made meanwhile (another device) shows as done in its list.
  const [markDone, setMarkDone] = useState<{ taskId: string; preselectId: string | null } | null>(null);
  const markDoneTask = useMemo(
    () => (markDone ? tasks?.find((t) => t.id === markDone.taskId) ?? null : null),
    [markDone, tasks]
  );

  // Grid sizing from the screen's measured width (correct in Split View and
  // Slide Over), mirroring useContentStyle('wide'): capped, then side-padded.
  const [width, onLayout] = useLayoutWidth();
  const contentStyle = useContentStyle('wide');
  const padding = sidePadding(breakpoint(width));
  // On a phone-width screen the segmented control leaves no room for a label: the Wall button is icon-only.
  const compact = breakpoint(width) === 'compact';
  const innerWidth = Math.min(width, maxContentWidth('wide')) - padding * 2;
  const cols = getColumns(innerWidth, MIN_CARD_WIDTH, 4, COLUMN_GAP);
  // TaskCard keeps TASK_CARD_SHADOW_BLEED of margin per side so its shadow is
  // not clipped by the swipe container. Take that back from the side padding
  // and add it to each cell and (negatively) to the gap, so the visible cards
  // sit exactly where they would without it.
  const bleed = TASK_CARD_SHADOW_BLEED;
  const listPadding = useMemo(() => ({ paddingHorizontal: Math.max(0, padding - bleed) }), [padding, bleed]);
  const cellWidth =
    cols > 1 ? (innerWidth - COLUMN_GAP * (cols - 1)) / cols + bleed * 2 : undefined;

  // Filter chips come from the same grouping as the sections (trimmed,
  // case-insensitive), so a chip and its section always match.
  const categories = useMemo(() => (tasks ? categoryFilterOptions(tasks) : []), [tasks]);

  // Active members only (soft-deleted ones are not in `members`): a task whose
  // only members were removed filters as unassigned (issue #202).
  const activeMemberIds = useMemo(() => members.map((m) => m.id), [members]);

  // Now / Show all (issues #245, #246; lib/task-board.ts). "Now" shows the
  // tasks due today whose block is the current one. The board clock re-reads
  // at each block, sleep and midnight boundary and when a card turns overdue,
  // so an always-on iPad changes by itself.
  const [listScope, setScope] = useState<BoardScope>(DEFAULT_BOARD_SCOPE);
  // A wall opened from Today has a scope of its own while it is up; the list keeps its choice.
  const scope = wallLink?.scope ?? listScope;
  const setWallScope = useCallback(
    (next: BoardScope) => (wallLink?.scope ? setWallLink({ ...wallLink, scope: next }) : setScope(next)),
    [wallLink]
  );
  const [dueTimes, setDueTimes] = useState<number[]>([]);
  const clock = useBoardClock(dueTimes);
  const board = useMemo(
    () =>
      buildBoard(tasks ?? [], {
        scope,
        block: clock.block,
        today: clock.today,
        tz: timezone,
        now: clock.now,
        viewerId: currentMember?.id,
        activeMemberIds,
      }),
    [tasks, scope, clock, timezone, currentMember?.id, activeMemberIds]
  );
  const nextDueKey = upcomingDueTimes(board, clock.now).join(',');
  useEffect(() => {
    setDueTimes(nextDueKey ? nextDueKey.split(',').map(Number) : []);
  }, [nextDueKey]);

  const filteredTasks = useMemo(
    () => filterTasks(board, activeFilters, currentMember?.id, activeMemberIds),
    [board, activeFilters, currentMember?.id, activeMemberIds]
  );

  // Today's chores done out of assigned, per active member (lib/task-progress),
  // over what the scope shows. The board clock re-renders the strip at each
  // household midnight, before the refetch lands, so yesterday's ticks never
  // show as today's.
  // Each member is counted as their own viewer (a shared one-off chore is done
  // per member), and only what is due today counts, also under Show all.
  const progress = useMemo(
    () => boardProgress(tasks ?? [], members, { scope, block: clock.block, today: clock.today, tz: timezone, now: clock.now }),
    [tasks, members, scope, clock, timezone]
  );

  // Sections by category. Counts use the same rule as the cards: the current
  // member's view of completion (lib/tasks-segment completionState), never the
  // member filter, so a header's done count equals the cards shown done.
  const groups = useMemo(
    () => groupTasksByCategory(filteredTasks, currentMember?.id, activeMemberIds),
    [filteredTasks, currentMember?.id, activeMemberIds]
  );
  // Group keys of every task (not the filtered list): stored collapsed keys of
  // categories nobody uses any more are pruned against this.
  const allGroupKeys = useMemo(
    () => (tasks ? new Set(tasks.map((t) => categoryKey(t.category))) : null),
    [tasks]
  );
  const { collapsed, toggle: toggleGroup } = useCollapsedTaskGroups(household?.id, allGroupKeys);
  const listRows = useMemo(() => buildTaskListRows(groups, collapsed, cols), [groups, collapsed, cols]);

  // Stable identities: TaskCard is memoised, so a fresh arrow here would
  // re-render every row on each filter change and on the 60s clock tick.
  const handleEdit = useCallback((task: TaskWithCompletions) => {
    setEditingTask(task);
    setShowForm(true);
  }, []);

  const handleMarkDoneFor = useCallback(
    (task: TaskWithCompletions, preselectId?: string | null) => setMarkDone({ taskId: task.id, preselectId: preselectId ?? null }),
    []
  );
  const handleCloseMarkDoneFor = useCallback(() => setMarkDone(null), []);
  const todayShows = useTodayShownNow();
  const closeWall = useCallback(() => {
    setWall(false);
    setWallLink(null);
  }, []);
  // The app went back to Today by itself: the wall closes too.
  useOnReturnHome(closeWall);
  const exitWall = useCallback(() => {
    closeWall();
    // Back to where it was opened from. A link from elsewhere may name Today on a device that does not show it.
    if (wallLink?.back && todayShows()) router.navigate('/(tabs)/today' as never);
  }, [closeWall, wallLink, todayShows, router]);
  const openCountdown = useCallback((id: string) => router.push(`/event/${id}`), [router]);

  const handleCloseForm = useCallback(() => {
    setShowForm(false);
    setEditingTask(null);
  }, []);

  const rowStyle = useMemo(() => ({ flexDirection: 'row' as const, gap: COLUMN_GAP - bleed * 2 }), [bleed]);
  const headerStyle = useMemo(() => ({ marginHorizontal: bleed }), [bleed]);

  // A header per section, then its cards in rows of `cols`. Fixed-width cells
  // so a lone card in the last row keeps its column width.
  const renderItem = useCallback(
    ({ item }: { item: TaskListRow<TaskWithCompletions> }) => {
      if (item.type === 'header') {
        return (
          <View style={headerStyle}>
            <TaskGroupHeader group={item.group} collapsed={item.collapsed} onToggle={toggleGroup} />
          </View>
        );
      }
      return (
        <View style={rowStyle}>
          {item.tasks.map((task) => (
            <View key={task.id} style={cellWidth === undefined ? styles.singleCell : { width: cellWidth }}>
              <TaskCard task={task} onEdit={handleEdit} onMarkDoneFor={handleMarkDoneFor} />
            </View>
          ))}
        </View>
      );
    },
    [handleEdit, handleMarkDoneFor, cellWidth, rowStyle, headerStyle, toggleGroup, styles.singleCell]
  );

  const renderEmpty = () => {
    const nothingNow = scope === 'now' && !hasActiveFilter(activeFilters) && (tasks?.length ?? 0) > 0;
    const copy = nothingNow ? emptyNowCopy(clock.block) : emptyTasksCopy(activeFilters);
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>{copy.title}</Text>
        <Text style={styles.emptySubtext}>{copy.subtitle}</Text>
      </View>
    );
  };

  return (
    // Celebrations for chores ticked on this screen (issue #525), over the list and the wall alike.
    <CelebrationScope resetKey={segment}>
    <SafeAreaView style={{flex: 1}} edges={['top']}>
    <View style={styles.container} onLayout={onLayout}>
      <View
        style={wall ? styles.hidden : styles.body}
        accessibilityElementsHidden={wall}
        importantForAccessibility={wall ? 'no-hide-descendants' : 'auto'}
      >
      {deviceModeNotice && (
        <DeviceModeNotice
          mode={deviceMode}
          isPad={isPadDevice()}
          onChange={() => router.push('/settings/shared-display' as never)}
          onAcknowledge={() => void acknowledgeNotice()}
        />
      )}
      {/* Segmented control: Tasks | Rewards. */}
      <View style={[styles.segmentWrap, { paddingHorizontal: padding }]}>
        <View style={styles.segmented} accessibilityRole="tablist">
          {SEGMENTS.map((seg) => {
            const selected = segment === seg.key;
            return (
              <TouchableOpacity
                key={seg.key}
                style={[styles.segment, selected && { backgroundColor: accent }]}
                onPress={() => setSegment(seg.key)}
                accessibilityRole="tab"
                accessibilityLabel={seg.a11yLabel}
                accessibilityState={{ selected }}
              >
                <Text style={[styles.segmentText, selected && [styles.segmentTextActive, { color: colors.textOnAccent }]]}>{seg.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {segment === 'tasks' && (
          <TouchableOpacity
            style={[styles.wallButton, compact && styles.wallButtonCompact]}
            onPress={() => setWall(true)}
            accessibilityRole="button"
            accessibilityLabel="Wall display"
            accessibilityHint="Shows every member's chores in large columns"
          >
            <Ionicons name="grid-outline" size={20} color={colors.textPrimary} />
            {!compact && <Text style={styles.wallButtonText}>Wall display</Text>}
          </TouchableOpacity>
        )}
      </View>

      {/* Star balances: tap a member to show only their tasks (Tasks segment). */}
      {starChips.length > 0 && (
        <View style={styles.chipsWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.chipsBar, { paddingHorizontal: padding }]}
          >
            {starChips.map((chip) => {
              const selected = segment === 'tasks' && memberFilter === chip.memberId;
              const body = (
                <>
                  <MemberMark avatar={chip.avatar_url} color={chip.color} size={24} dotStyle={styles.chipDot} />
                  <Text style={styles.chipName} numberOfLines={1}>{chip.name}</Text>
                  <Ionicons name="star" size={14} color={colors.gold} />
                  <Text style={styles.chipStars}>{chip.stars}</Text>
                </>
              );
              const chipStyle = [
                styles.starChip,
                selected && { borderColor: chip.color, backgroundColor: chip.color + '22' },
              ];
              if (segment !== 'tasks') {
                return (
                  <View
                    key={chip.memberId}
                    style={chipStyle}
                    accessible
                    accessibilityLabel={chipBalanceLabel(chip)}
                  >
                    {body}
                  </View>
                );
              }
              return (
                <TouchableOpacity
                  key={chip.memberId}
                  style={chipStyle}
                  onPress={() => setFilterState((s) => toggleMemberChip({ ...s, memberId: memberFilter }, chip.memberId))}
                  accessibilityRole="button"
                  accessibilityLabel={chipA11yLabel(chip, selected)}
                  accessibilityState={{ selected }}
                >
                  {body}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Both segments stay mounted (scroll position survives switching); the
          hidden one is display:none and out of the accessibility tree. */}
      <View
        style={segment === 'rewards' ? styles.body : styles.hidden}
        accessibilityElementsHidden={segment !== 'rewards'}
        importantForAccessibility={segment === 'rewards' ? 'auto' : 'no-hide-descendants'}
      >
        <RewardsView embedded />
      </View>
      <View
        style={segment === 'tasks' ? styles.body : styles.hidden}
        accessibilityElementsHidden={segment !== 'tasks'}
        importantForAccessibility={segment === 'tasks' ? 'auto' : 'no-hide-descendants'}
      >
      <MemberProgress progress={progress} paddingHorizontal={padding} />

      {/* Now / Show all (issue #245): its own control group, apart from the filter chips' tablist. */}
      <View style={[styles.filterBarWrap, styles.scopeRow, { paddingHorizontal: padding }]}>
        <View style={styles.scopeGroup} accessibilityRole="tablist" accessibilityLabel="Tasks to show">
          {(['now', 'all'] as const).map((s) => (
            <TouchableOpacity
              key={`scope-${s}`}
              style={[styles.filterChip, styles.scopeChip, scope === s && { backgroundColor: accent }]}
              onPress={() => setScope(s)}
              accessibilityRole="tab"
              accessibilityLabel={s === 'now' ? scopeLabel('now', clock.block) : 'Show all tasks'}
              accessibilityHint={s === 'now' ? 'Shows only what is due in this part of the day' : undefined}
              accessibilityState={{ selected: scope === s }}
            >
              {s === 'now' && (
                <Ionicons name="time-outline" size={16} color={scope === s ? colors.textOnAccent : colors.textSecondary} />
              )}
              <Text style={[styles.filterText, scope === s && [styles.filterTextActive, { color: colors.textOnAccent }]]}>
                {scopeLabel(s, clock.block)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Filter bar: scrolls sideways when the categories outgrow the width. */}
      <View style={styles.filterBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.filterBar, { paddingHorizontal: padding }]}
          accessibilityRole="tablist"
          accessibilityLabel="Filter tasks"
        >
          <TouchableOpacity
            style={[styles.filterChip, filter === 'mine' && { backgroundColor: accent }]}
            onPress={() => setFilterState((s) => selectFilter(s, 'mine'))}
            accessibilityRole="tab"
            accessibilityLabel="My Tasks"
            accessibilityState={{ selected: filter === 'mine' }}
          >
            <Text style={[styles.filterText, filter === 'mine' && [styles.filterTextActive, { color: colors.textOnAccent }]]}>My Tasks</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.filterChip, filter === 'all' && { backgroundColor: accent }]}
            onPress={() => setFilterState((s) => selectFilter(s, 'all'))}
            accessibilityRole="tab"
            accessibilityLabel="All tasks"
            accessibilityState={{ selected: filter === 'all' }}
          >
            <Text style={[styles.filterText, filter === 'all' && [styles.filterTextActive, { color: colors.textOnAccent }]]}>All</Text>
          </TouchableOpacity>
          {categories.map((cat) => (
            <TouchableOpacity
              key={cat}
              style={[styles.filterChip, filter === cat && { backgroundColor: accent }]}
              onPress={() => setFilterState((s) => selectFilter(s, cat))}
              accessibilityRole="tab"
              accessibilityLabel={`Category: ${cat}`}
              accessibilityState={{ selected: filter === cat }}
            >
              <Text style={[styles.filterText, filter === cat && [styles.filterTextActive, { color: colors.textOnAccent }]]}>{cat}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* One column of rows: headers and card rows (the grid is built in buildTaskListRows). */}
      <FlatList
        data={listRows}
        renderItem={renderItem}
        keyExtractor={(item) => item.key}
        contentContainerStyle={[contentStyle, listPadding, listRows.length === 0 ? styles.emptyContainer : styles.listContent]}
        ListEmptyComponent={isLoading ? null : renderEmpty}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      />

      {/* FAB lives in the Tasks body, so it never floats over Rewards (which has its own admin-gated Create Reward button). */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: accent }]}
        onPress={() => { setEditingTask(null); setShowForm(true); }}
        accessibilityRole="button"
        accessibilityLabel="Create new task"
      >
        {/* A glyph in a fixed circle, not words: it stays the size it is. */}
        <Text style={[styles.fabText, { color: colors.textOnAccent }]} maxTextScale={1}>+</Text>
      </TouchableOpacity>
      </View>
      </View>

      {/* With "Always show countdowns" on (#248), the wall has them at the top too. */}
      {wall && <AlwaysCountdownBand onOpen={openCountdown} />}
      {wall && (
        <TasksWallView
          tasks={tasks ?? []}
          clock={clock}
          onExit={exitWall}
          onMarkDoneFor={handleMarkDoneFor}
          scope={scope}
          block={clock.block}
          onScopeChange={setWallScope}
          onCompleted={onCompletedShared}
          focus={wallLink?.focus}
        />
      )}

      <TaskForm visible={showForm} onClose={handleCloseForm} editTask={editingTask} />
      <MarkDoneForSheet
        task={markDoneTask}
        preselectId={markDone?.preselectId}
        onClose={handleCloseMarkDoneFor}
        onCompleted={onCompletedShared}
      />
      {/* Over the list and the wall alike, above the bottom safe area. */}
      <PantryToast toast={toast} onDismiss={dismissToast} />
    </View>
    </SafeAreaView>
    </CelebrationScope>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  body: {
    flex: 1,
  },
  hidden: {
    display: 'none',
  },
  segmentWrap: {
    backgroundColor: colors.surface,
    paddingTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  wallButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: colors.surfaceSecondary,
  },
  wallButtonCompact: {
    paddingHorizontal: 0,
    width: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  wallButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  segmented: {
    flexShrink: 1,
    flexDirection: 'row',
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  segment: {
    minHeight: MIN_TAP_TARGET,
    minWidth: 120,
    paddingHorizontal: 18,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  segmentText: {
    fontSize: 15,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  segmentTextActive: {
    color: colors.textOnAccent,
    fontWeight: '700',
  },
  chipsWrap: {
    backgroundColor: colors.surface,
  },
  chipsBar: {
    flexDirection: 'row',
    paddingVertical: 8,
    gap: 8,
  },
  starChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  chipDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  chipName: {
    fontSize: 14,
    color: colors.textPrimary,
    maxWidth: 140,
  },
  chipStars: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.goldText,
  },
  filterBarWrap: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  filterBar: {
    flexDirection: 'row',
    paddingVertical: 12,
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: colors.surfaceSecondary,
    minHeight: 44,
    justifyContent: 'center',
  },
  filterText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  filterTextActive: {
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  scopeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scopeRow: {
    borderBottomWidth: 0,
    paddingTop: 12,
  },
  scopeGroup: {
    flexDirection: 'row',
    gap: 8,
  },
  singleCell: {
    flex: 1,
  },
  listContent: {
    paddingTop: 8,
    // Clears the FAB (56 + 24 bottom offset) so the last card stays tappable.
    paddingBottom: 88,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  empty: {
    alignItems: 'center',
    padding: 32,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textTertiary,
  },
  emptySubtext: {
    fontSize: 14,
    color: colors.textTertiary,
    marginTop: 4,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 5,
  },
  fabText: {
    fontSize: 28,
    color: colors.textOnAccent,
    fontWeight: '300',
    marginTop: -2,
  },
});
