import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, type LayoutChangeEvent, ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { Text } from '../ui/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useLayoutWidth } from '../../hooks/useLayoutWidth';
import { useHouseholdToday } from '../../hooks/useHouseholdToday';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { useCompleteTaskFor } from '../../hooks/mutations/useTaskMutations';
import { useDeviceMode } from '../../hooks/useDeviceMode';
import type { CompletedTask, ToastCompletion } from '../../hooks/useCompletionUndo';
import type { DeviceMode } from '../../lib/device-mode';
import type { TaskWithCompletions } from '../../hooks/queries/useTasksQuery';
import { AdminAccessDeniedError } from '../../lib/mark-done-for';
import {
  buildWallColumns,
  createInFlight,
  wallColumnWidth,
  wallItemLabel,
  wallTapHint,
  wallTapRoute,
  type WallColumn,
  type WallItem,
  type WallTap,
} from '../../lib/task-wall';
import { scopeA11yLabel, type BoardInfo, type BoardScope } from '../../lib/task-board';
import { dueLabel } from '../../lib/task-schedule';
import type { BoardClock } from '../../hooks/useBoardClock';
import { useTimeFormat } from '../../hooks/useTimeFormat';
import { TIME_BLOCK_LABELS, type TimeBlock } from '../../lib/time-blocks';
import { useAppTheme, type Palette } from '../../theme';
import { taskPicture } from '../../lib/task-picture';
import { ProgressBar } from './MemberProgress';
import { TaskPicture } from './TaskPicture';
import { useTextSize } from '../ui/Text';
import { MemberMark } from '../household/MemberAvatar';

/** Space between columns, and around the board. */
const GAP = 16;
/** Chore rows and their checkbox: sized for a child's finger from across the room. */
const ROW_MIN_HEIGHT = 76;
const CHECK_SIZE = 56;
/** A chore's picture (#247): what a child who cannot read yet looks for, from across the room. */
const PICTURE_SIZE = 72;
/**
 * With a larger text size (#255), a column narrower than this (grown with the
 * text) has no room for a title beside its checkbox: the title goes below.
 */
const STACK_BELOW = 300;
/**
 * How far Dynamic Type may enlarge the header (#487). Without a limit the title
 * and the buttons fill a phone and leave no room for the chores.
 */
const TITLE_MAX_FONT = 1.5;
const BUTTON_MAX_FONT = 2;
/**
 * In a window lower than this (a phone held sideways) the app's own text size
 * does not enlarge the title: a second header line would take the chores' room.
 */
const SHORT_WINDOW = 500;
/** The star-pop animation on a completed chore. */
const POP_MS = 200;
/** A link can open the wall under a finger that taps twice: for this long after it, a chore takes no tap. */
const LINK_QUIET_MS = 500;

interface TasksWallViewProps {
  tasks: readonly TaskWithCompletions[];
  /** Leave the wall and return to the list. */
  onExit: () => void;
  /** Opens "Mark done for…" (the Tasks screen owns the sheet); `preselectId` is the member to highlight. */
  onMarkDoneFor: (task: TaskWithCompletions, preselectId: string | null) => void;
  /** The board clock (block, household today, now) the columns are built at. */
  clock: Pick<BoardClock, 'block' | 'today' | 'now'>;
  /** Now / Show all (lib/task-board.ts); every column applies it for its own member. */
  scope: BoardScope;
  /** The current routine block, for the title. */
  block: TimeBlock;
  onScopeChange: (scope: BoardScope) => void;
  /**
   * A tap completed a chore (shared display, issue #366): the Tasks screen
   * shows the Undo toast. Called with the completion row it made.
   */
  onCompleted?: (task: CompletedTask, memberName: string | undefined, completion: ToastCompletion) => void;
  /** A column to bring into view (a link to the wall); a new object asks again. */
  focus?: { memberId?: string };
}

/**
 * Wall display (issue #166): one column per member with their chores, a big
 * progress bar and big tap targets, for an iPad on the wall.
 *
 * - Taps go through wallTapRoute (lib/task-wall.ts): the viewer's own column
 *   completes at once, any other column opens "Mark done for…" (PIN rules
 *   apply there), nothing happens for a chore that is already done. On a
 *   shared family display (issue #366) a tap in any member's column completes
 *   it for that member with no PIN, and the Tasks screen shows Undo.
 * - It reads the same tasks query as the list, so a completion made on another
 *   screen (or another path such as the sheet) shows here as soon as the
 *   query refetches, and the day key re-renders it at the household midnight.
 * - Screensaver and sleep: it holds no keep-awake and no idle timer of its
 *   own. The app-wide idle store already sees every touch (a tap here is
 *   activity) and puts the screensaver over this view when it goes idle; the
 *   view stays mounted underneath and is exactly as it was when the overlay
 *   is dismissed.
 * - Columns share the width when they fit and scroll sideways when they do
 *   not (measured width, so portrait, landscape and Split View all work).
 */
export function TasksWallView({ tasks, clock, onExit, onMarkDoneFor, scope, block, onScopeChange, onCompleted, focus }: TasksWallViewProps) {
  const { members, currentMember, currentMemberStored, timezone } = useHousehold();
  const { mode: deviceMode } = useDeviceMode();
  const { colors } = useAppTheme();
  const { roomy } = useTextSize();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // Sideways, the sensor housing and the rounded corners are at the sides. Both are 0 on an iPad.
  const sidePadding = { paddingLeft: GAP + insets.left, paddingRight: GAP + insets.right };
  const styles = useMemo(() => roomy(makeStyles(colors), WALL_ROOMY), [colors, roomy]);
  // mutateAsync is stable; the mutation object is not.
  const { mutateAsync: completeAsync } = useCompleteTaskFor();
  const [width, onLayout] = useLayoutWidth();
  // The day key is the clock: it changes at the household midnight, which re-derives "done today".
  const todayKey = useHouseholdToday();
  const columns = useMemo(
    () => buildWallColumns(tasks, members, timezone, clock.now, undefined, { scope, block: clock.block, today: clock.today }),
    // todayKey changes when the household day does.
    [tasks, members, timezone, todayKey, clock, scope]
  );
  const activeIds = useMemo(() => members.map((m) => m.id), [members]);
  // One completion per chore and member at a time. Not the mutation's own
  // isPending: that would drop a tap on another chore while one is running.
  const [inFlight] = useState(() => createInFlight());
  // The time until which chores take no tap, set when a link asks for a column (`focus`).
  const quietUntil = useRef(0);
  // Only a stored profile is the viewer (as in #229): the first-member
  // fallback is not known to be the person at the iPad, so it gets no free
  // completion and every tap goes through "Mark done for…".
  const viewerId = currentMemberStored ? currentMember?.id ?? null : null;

  const routeFor = useCallback(
    (column: WallColumn<TaskWithCompletions>, item: WallItem<TaskWithCompletions>): WallTap =>
      wallTapRoute({
        task: item.task,
        columnMemberId: column.memberId,
        done: item.done,
        dueToday: item.board?.day.dueToday,
        viewerId,
        activeMemberIds: activeIds,
        deviceMode,
      }),
    [viewerId, activeIds, deviceMode]
  );

  const handleTap = useCallback(
    (column: WallColumn<TaskWithCompletions>, item: WallItem<TaskWithCompletions>) => {
      if (Date.now() < quietUntil.current) return;
      const route = routeFor(column, item);
      if (route.kind === 'ignore') return;
      if (route.kind === 'sheet') {
        onMarkDoneFor(item.task, route.preselectId);
        return;
      }
      const memberName = members.find((m) => m.id === route.memberId)?.name;
      const started = inFlight.start(
        `${item.task.id}:${route.memberId}`,
        async () => {
          const completion = await completeAsync({ task: item.task, memberId: route.memberId });
          // null: already done today (another device, or a stale board): nothing to undo.
          if (completion && onCompleted) onCompleted({ id: item.task.id, title: item.task.title }, memberName, completion);
        },
        (error) => {
          if (error instanceof AdminAccessDeniedError) return;
          Alert.alert('Could not complete task', error instanceof Error ? error.message : 'Please try again.');
        }
      );
      // Fire-and-forget: a rejected haptic must never block the mutation.
      if (started) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    },
    [routeFor, onMarkDoneFor, inFlight, completeAsync, members, onCompleted]
  );

  const colWidth = wallColumnWidth(width - insets.left - insets.right, columns.length, GAP, GAP);
  // Columns are as tall as the board, so each scrolls its own chores. Measured:
  // a horizontal ScrollView does not give its children a bounded height.
  const [boardHeight, setBoardHeight] = useState(0);
  const onBoardLayout = useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    setBoardHeight((prev) => (prev === h ? prev : h));
  }, []);
  const colHeight = Math.max(boardHeight - GAP, 0) || undefined;

  // The column that was asked for is brought into view, also when the board is laid out anew (its measured width, a
  // rotation, a member), until a finger touches the board.
  const boardRef = useRef<ScrollView>(null);
  const wanted = useRef<string | null>(null);
  const asked = useRef<TasksWallViewProps['focus']>(undefined);
  const showWanted = useCallback(() => {
    const index = columns.findIndex((c) => c.id === wanted.current);
    if (index < 0) return;
    const content = columns.length * (colWidth + GAP) + GAP + insets.left + insets.right;
    boardRef.current?.scrollTo({ x: Math.max(0, Math.min(index * (colWidth + GAP), content - width)), animated: false });
  }, [columns, colWidth, width, insets.left, insets.right]);
  useEffect(() => {
    if (asked.current === focus) return;
    asked.current = focus;
    if (focus) quietUntil.current = Date.now() + LINK_QUIET_MS;
    wanted.current = focus?.memberId ?? null;
    showWanted();
  }, [focus, showWanted]);

  return (
    <View style={styles.container} onLayout={onLayout}>
      {/*
        Exit is never pushed off the screen (#487). The header and its buttons are reversed rows that wrap,
        with Exit first: when everything fits, the title is on the left and Exit at the right end; when it
        does not, the buttons stay on the first line, Exit at its right, and what is left goes below.
        On a phone held sideways the side insets keep the title, Exit and the columns clear of the sensor housing.
      */}
      <View style={[styles.header, sidePadding]}>
        <View style={styles.headerButtons}>
          <TouchableOpacity
            style={styles.exit}
            onPress={onExit}
            accessibilityRole="button"
            accessibilityLabel="Exit wall display"
          >
            <Ionicons name="close" size={24} color={colors.textPrimary} />
            <Text style={styles.exitText} maxFontSizeMultiplier={BUTTON_MAX_FONT}>Exit</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.exit}
            onPress={() => onScopeChange(scope === 'now' ? 'all' : 'now')}
            accessibilityRole="button"
            accessibilityLabel={scope === 'now' ? 'Show all chores' : `Show ${TIME_BLOCK_LABELS[block].toLowerCase()} chores only`}
          >
            <Ionicons name={scope === 'now' ? 'list-outline' : 'time-outline'} size={24} color={colors.textPrimary} />
            <Text style={styles.exitText} maxFontSizeMultiplier={BUTTON_MAX_FONT}>{scope === 'now' ? 'Show all' : 'Show now'}</Text>
          </TouchableOpacity>
        </View>
        <Text
          style={styles.title}
          maxFontSizeMultiplier={TITLE_MAX_FONT}
          maxTextScale={windowHeight < SHORT_WINDOW ? 1 : undefined}
          accessibilityRole="header"
          accessibilityLabel={scopeA11yLabel(scope, block)}
        >
          {scope === 'now' ? `${TIME_BLOCK_LABELS[block]} chores` : 'All chores'}
        </Text>
      </View>
      {columns.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No members yet</Text>
        </View>
      ) : (
        <ScrollView
          ref={boardRef}
          testID="wall-board"
          onContentSizeChange={showWanted}
          onTouchStart={() => (wanted.current = null)}
          horizontal
          // Re-key so a rotation re-lays the columns from the left.
          key={`${columns.length}:${colWidth}`}
          style={styles.boardScroll}
          onLayout={onBoardLayout}
          contentContainerStyle={[styles.board, sidePadding]}
          showsHorizontalScrollIndicator
        >
          {columns.map((column) => (
            <WallColumnView
              key={column.id}
              column={column}
              width={colWidth}
              height={colHeight}
              routeFor={routeFor}
              onTap={handleTap}
              deviceMode={deviceMode}
              emptyText={scope === 'now' ? 'Nothing due now' : 'No chores'}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

interface ColumnProps {
  column: WallColumn<TaskWithCompletions>;
  width: number;
  /** Undefined until the board is measured. */
  height: number | undefined;
  routeFor: (column: WallColumn<TaskWithCompletions>, item: WallItem<TaskWithCompletions>) => WallTap;
  onTap: (column: WallColumn<TaskWithCompletions>, item: WallItem<TaskWithCompletions>) => void;
  deviceMode: DeviceMode;
  /** Shown in a column with no chores. */
  emptyText: string;
}

function WallColumnViewComponent({ column, width, height, routeFor, onTap, deviceMode, emptyText }: ColumnProps) {
  const { colors } = useAppTheme();
  const { boxScale, box, roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), WALL_ROOMY), [colors, roomy]);
  const stacked = boxScale > 1 && width < box(STACK_BELOW);
  const accent = column.color ?? colors.textSecondary;
  return (
    <View style={[styles.column, { width, height }]}>
      <View style={styles.columnHeader}>
        {/* The bar below says all of this to VoiceOver ("Ann: 3 of 5 chores done"). */}
        <View style={styles.nameRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <MemberMark avatar={column.avatar_url} color={accent} size={36} dotStyle={styles.dot} />
          <Text style={styles.name} numberOfLines={1}>{column.name}</Text>
          <Text style={styles.count}>{column.done}/{column.total}</Text>
        </View>
        <ProgressBar
          progress={{
            memberId: column.id,
            name: column.name,
            color: column.color,
            done: column.done,
            total: column.total,
            percent: column.percent,
            a11yLabel: column.a11yLabel,
          }}
          height={14}
        />
      </View>
      <ScrollView style={styles.choresScroll} contentContainerStyle={styles.chores}>
        {column.items.length === 0 ? (
          <Text style={styles.noChores}>{emptyText}</Text>
        ) : (
          column.items.map((item) => (
            <WallChore key={item.task.id} column={column} item={item} routeFor={routeFor} onTap={onTap} deviceMode={deviceMode} stacked={stacked} />
          ))
        )}
      </ScrollView>
    </View>
  );
}

const WallColumnView = React.memo(WallColumnViewComponent);

interface ChoreProps {
  column: WallColumn<TaskWithCompletions>;
  item: WallItem<TaskWithCompletions>;
  routeFor: ColumnProps['routeFor'];
  onTap: ColumnProps['onTap'];
  deviceMode: DeviceMode;
  /** The title below the checkbox: larger text in a narrow column. */
  stacked: boolean;
}

function WallChoreComponent({ column, item, routeFor, onTap, deviceMode, stacked }: ChoreProps) {
  const { colors } = useAppTheme();
  const { boxScale, roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), WALL_ROOMY), [colors, roomy]);
  const reduceMotion = useReduceMotion();
  const pop = useRef(new Animated.Value(0)).current;
  const { task, done } = item;
  const stars = Math.max(0, Math.floor(task.star_value ?? 0));
  const { formatHHmm } = useTimeFormat();
  // When it is due (schema v9), from the board the list built; nothing once it is done.
  const board: BoardInfo | undefined = item.board;
  const due = board && !done ? dueLabel(task, board.day, board.today, formatHHmm, board.overdue) : null;

  const route = routeFor(column, item);
  const press = useCallback(() => {
    // The star pop of the list's card: only when this tap completes the chore
    // (not when it opens the sheet), and skipped under Reduce Motion.
    if (route.kind === 'complete' && !reduceMotion) {
      Animated.sequence([
        Animated.timing(pop, { toValue: 1, duration: POP_MS, useNativeDriver: true }),
        Animated.timing(pop, { toValue: 0, duration: POP_MS, useNativeDriver: true }),
      ]).start();
    }
    onTap(column, item);
  }, [column, item, route.kind, reduceMotion, onTap, pop]);

  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [1, 1.25] });
  const picture = taskPicture(task.icon);
  const check = (
    <Animated.View
      style={[
        styles.check,
        done && item.skipped
          ? { backgroundColor: colors.surfaceSecondary, borderColor: colors.textSecondary }
          : done
            ? { backgroundColor: colors.taskComplete, borderColor: colors.taskComplete }
            : { borderColor: colors.textSecondary },
        { transform: [{ scale }] },
      ]}
    >
      {done &&
        (item.skipped ? (
          <Ionicons name="play-skip-forward" size={30} color={colors.textSecondary} />
        ) : (
          <Ionicons name="checkmark" size={36} color={colors.textOnTaskComplete} />
        ))}
    </Animated.View>
  );
  const text = (
    <View style={styles.choreText}>
      <Text style={[styles.choreTitle, done && !item.skipped && styles.choreTitleDone]} numberOfLines={boxScale > 1 ? 4 : 3}>
        {task.title}
      </Text>
      {due && <Text style={[styles.choreDue, board?.overdue && { color: colors.dangerText }]}>{due}</Text>}
      {item.skipped && <Text style={styles.choreDue}>Skipped today</Text>}
    </View>
  );
  const starCount = (
    <View style={styles.stars}>
      <Ionicons name="star" size={22} color={colors.warning} />
      <Text style={styles.starCount}>{stars}</Text>
    </View>
  );
  return (
    <TouchableOpacity
      style={[styles.chore, (picture !== null || stacked) && styles.chorePicture, done && styles.choreDone]}
      onPress={press}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={[wallItemLabel(task.title, stars, done, column.name, item.skipped), ...(due ? [due] : [])].join(', ')}
      accessibilityHint={wallTapHint(route, { memberName: column.memberId ? column.name : undefined, deviceMode })}
      accessibilityState={{ checked: done }}
    >
      {stacked ? (
        <>
          <View style={styles.pictureRow}>
            {check}
            {picture ? <TaskPicture icon={task.icon} size={PICTURE_SIZE} /> : starCount}
          </View>
          {/* Not in a row, so the title has the column's whole width. */}
          <View>
            {text}
            {picture ? starCount : null}
          </View>
        </>
      ) : picture ? (
        <>
          <View style={styles.pictureRow}>
            {check}
            <TaskPicture icon={task.icon} size={PICTURE_SIZE} />
          </View>
          <View style={styles.pictureText}>
            {text}
            {starCount}
          </View>
        </>
      ) : (
        <>
          {check}
          {text}
          {starCount}
        </>
      )}
    </TouchableOpacity>
  );
}

const WallChore = React.memo(WallChoreComponent);

/** The rows and cards that 'roomy' spacing gives more air. */
const WALL_ROOMY = ['header', 'columnHeader', 'chores', 'chore'] as const;

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  // The side padding is set with the safe area insets.
  header: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 8,
    paddingVertical: 12,
  },
  headerButtons: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    gap: 12,
    maxWidth: '100%',
  },
  title: {
    // Takes the rest of its line, so it starts at the left. No flexShrink with
    // it: Yoga then gives the title a basis of 0, and it never wraps (#487).
    flexGrow: 1,
    maxWidth: '100%',
    fontSize: 32,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  exit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 56,
    minWidth: 56,
    paddingHorizontal: 18,
    borderRadius: 28,
    backgroundColor: colors.surfaceSecondary,
  },
  exitText: {
    fontSize: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  boardScroll: {
    flex: 1,
  },
  board: {
    paddingHorizontal: GAP,
    paddingBottom: GAP,
    gap: GAP,
  },
  column: {
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  columnHeader: {
    padding: 16,
    gap: 12,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  name: {
    flex: 1,
    fontSize: 28,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  count: {
    fontSize: 22,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  choresScroll: {
    flex: 1,
  },
  chores: {
    padding: 12,
    paddingTop: 0,
    gap: 8,
  },
  chore: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: ROW_MIN_HEIGHT,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: colors.background,
  },
  // A chore with a picture: the checkbox and the picture on top, the title and
  // stars below, because the narrowest column has no room for all four in a row.
  chorePicture: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 6,
  },
  pictureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  pictureText: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  choreDone: {
    opacity: 0.6,
  },
  check: {
    width: CHECK_SIZE,
    height: CHECK_SIZE,
    borderRadius: 16,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choreText: {
    flex: 1,
  },
  choreDue: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: 2,
  },
  choreTitle: {
    fontSize: 22,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  choreTitleDone: {
    textDecorationLine: 'line-through',
    color: colors.textSecondary,
  },
  stars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  starCount: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.goldText,
  },
  noChores: {
    fontSize: 20,
    textAlign: 'center',
    paddingVertical: 32,
    color: colors.textSecondary,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 24,
    color: colors.textSecondary,
  },
});
