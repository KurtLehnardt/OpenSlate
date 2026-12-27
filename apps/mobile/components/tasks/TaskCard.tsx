import React, { useRef, useCallback, useMemo } from 'react';
import { View, StyleSheet, Animated, TouchableOpacity, ActionSheetIOS, Platform, Alert, findNodeHandle } from 'react-native';
import { Text, useTextSize } from '../ui/Text';
import { Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { TaskWithCompletions } from '../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useCompleteTask, useDeleteTask, useSkipTask, useUndoSkip } from '../../hooks/mutations/useTaskMutations';
import { useTimeFormat } from '../../hooks/useTimeFormat';
import { useDeviceMode } from '../../hooks/useDeviceMode';
import { confirmDelete } from '../../lib/delete-guard';
import { canActToday, type BoardInfo } from '../../lib/task-board';
import { describeTaskRepeat, dueLabel, repeatRule, scheduleKind, streakLabel } from '../../lib/task-schedule';
import { TIME_BLOCK_LABELS } from '../../lib/time-blocks';
import { useAppTheme, type Palette } from '../../theme';
import { assignedIds, joinNames, membersFor } from '../../lib/member-assign';
import { assignedToHint, completionState, sharedProgressLabel } from '../../lib/tasks-segment';
import { AdminAccessDeniedError, canMarkDoneForAnyone, markDoneRoute, markDoneTargets, skipTarget, undoSkipLabel, undoSkipTargets } from '../../lib/mark-done-for';
import { MemberAvatarStack } from '../household/MemberAvatarStack';
import { taskPicture } from '../../lib/task-picture';
import { TaskPicture } from './TaskPicture';

/** Stars rendered as icons before falling back to a "xN" multiplier. */
const MAX_STAR_ICONS = 5;
/** The task's picture (#247), as tall as the card's two lines. */
const PICTURE_SIZE = 44;
const MARK_DONE_FOR_LABEL = 'Mark done for…';
const SKIP_LABEL = 'Skip for today';

interface TaskCardProps {
  /** The task; `board` (lib/task-board.ts) adds its schedule as seen today, when the list built one. */
  task: TaskWithCompletions & { board?: BoardInfo };
  onEdit?: (task: TaskWithCompletions) => void;
  /**
   * Opens "Mark done for…" (long press, the overflow action, or plain Mark Done
   * on a task the viewer is not assigned to); `preselectId` is the sole
   * assignee, if any. Omit to hide it. Must be stable.
   */
  onMarkDoneFor?: (task: TaskWithCompletions, preselectId?: string | null) => void;
}

function TaskCardComponent({ task, onEdit, onMarkDoneFor }: TaskCardProps) {
  const { members, currentMember, timezone } = useHousehold();
  const { colors } = useAppTheme();
  const { roomy, factor } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['card']), [colors, roomy]);
  const completeTask = useCompleteTask();
  const deleteTask = useDeleteTask();
  const skipTask = useSkipTask();
  const undoSkip = useUndoSkip();
  const { formatHHmm } = useTimeFormat();
  const { mode: deviceMode } = useDeviceMode();
  const swipeableRef = useRef<Swipeable>(null);
  // iPad shows the action sheet as a popover, which needs a view to point at.
  const cardRef = useRef<React.ComponentRef<typeof TouchableOpacity>>(null);
  const starAnim = useRef(new Animated.Value(0)).current;
  // Guards the window between the tap and the mutation settling. `isPending`
  // alone is not enough: it is still false on the synchronous second call.
  const isCompleting = useRef(false);

  // Every member of the task (schema v4), primary first.
  const assigned = React.useMemo(
    () => membersFor(assignedIds(task, task.assigned_member_id), members),
    [task, members]
  );
  const assignedMember = assigned[0];
  // Shared tasks (several members) are completed per member: one child's tick
  // must not block the others (lib/tasks-segment completionState).
  const activeIds = React.useMemo(() => members.map((m) => m.id), [members]);
  const completion = completionState(task, currentMember?.id, activeIds);
  const done = completion.done;
  // A viewer who is not a member of a shared task may not complete it: no
  // Mark Done, no swipe action, and the card says who it is assigned to.
  // Not due today (reached through Show all): it cannot be done, credited or
  // skipped early, that would not count for its schedule. A task without a
  // board (no schedule info) is always due.
  const notDue = !canActToday(task.board);
  const canComplete = completion.canComplete && !notDue;
  const activeAssigned = React.useMemo(
    () => assigned.filter((m) => activeIds.includes(m.id)),
    [assigned, activeIds]
  );

  // "Mark done for…" is offered while someone can still be credited, also to a
  // viewer who may not complete a shared task themselves (a parent's profile).
  const canMarkDoneFor = React.useMemo(
    () => !!onMarkDoneFor && !notDue && canMarkDoneForAnyone(markDoneTargets(task, members, currentMember?.id, task.board ? { today: task.board.today, tz: timezone } : undefined)),
    [onMarkDoneFor, notDue, task, members, currentMember?.id, timezone]
  );
  const handleMarkDoneFor = useCallback(() => {
    if (canMarkDoneFor) onMarkDoneFor?.(task);
  }, [canMarkDoneFor, onMarkDoneFor, task]);
  // Plain Mark Done on a chore assigned to someone else must not credit the
  // viewer (a parent on a child's task): it opens "Mark done for…" instead,
  // with the sole assignee preselected. On a shared display (issue #366) it
  // always asks who did it, with no PIN.
  const route = React.useMemo(
    () => markDoneRoute(task, currentMember?.id, activeIds, deviceMode),
    [task, currentMember?.id, activeIds, deviceMode]
  );

  // Skip for today (schema v9): for the viewer, or a single assignee's chore
  // (an admin action, asked for in skipTaskFor). Undo removes that skip.
  const skipFor = React.useMemo(() => skipTarget(task, currentMember?.id, activeIds), [task, currentMember?.id, activeIds]);
  const skipped = task.board?.skipped ?? false;
  const canSkip = !done && canComplete && skipFor !== null;
  // Every skip made today can be undone: your own freely, anyone else's with the PIN.
  const undoOptions = React.useMemo(
    () =>
      undoSkipTargets(task, currentMember?.id, activeIds).map((id) => {
        const name = members.find((m) => m.id === id)?.name;
        return { id, name, label: undoSkipLabel(id, currentMember?.id, name) };
      }),
    [task, currentMember?.id, activeIds, members]
  );
  const handleSkip = useCallback(() => {
    if (!skipFor || skipTask.isPending) return;
    skipTask.mutate(
      { task, memberId: skipFor },
      {
        onError: (error) => {
          if (error instanceof AdminAccessDeniedError) return;
          Alert.alert('Could not skip task', error instanceof Error ? error.message : 'Please try again.');
        },
      }
    );
  }, [skipFor, skipTask, task]);
  const handleUndoSkip = useCallback((memberId: string, name?: string) => {
    if (undoSkip.isPending) return;
    undoSkip.mutate(
      { task, memberId, name },
      {
        onError: (error) => {
          if (error instanceof AdminAccessDeniedError) return;
          Alert.alert('Could not undo the skip', error instanceof Error ? error.message : 'Please try again.');
        },
      }
    );
  }, [undoSkip, task]);

  /**
   * Idempotent. Both the swipe gesture (`onSwipeableOpen`) and the revealed
   * "Done" button route here, and previously each fired its own mutation —
   * swiping open then tapping awarded the stars twice.
   */
  const handleComplete = useCallback(() => {
    if (isCompleting.current || completeTask.isPending || done || !canComplete) return;
    if (route.kind === 'sheet' && onMarkDoneFor) {
      swipeableRef.current?.close();
      onMarkDoneFor(task, route.preselectId);
      return;
    }
    isCompleting.current = true;

    // Fire-and-forget: a rejected haptic must never block the mutation.
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    Animated.sequence([
      Animated.timing(starAnim, { toValue: 1, duration: 300, useNativeDriver: true }),
      Animated.timing(starAnim, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start();

    completeTask.mutate(task, {
      onError: (error) => {
        Alert.alert('Could not complete task', error instanceof Error ? error.message : 'Please try again.');
      },
      onSettled: () => {
        isCompleting.current = false;
      },
    });
    swipeableRef.current?.close();
  }, [completeTask, task, starAnim, done, canComplete, route, onMarkDoneFor]);

  // The PIN first when one is set, on every device (issue #366, lib/delete-guard.ts), then the question.
  const handleDelete = useCallback(() => {
    void confirmDelete(
      'task',
      { title: 'Delete Task', message: `Are you sure you want to delete "${task.title}"?` },
      () => deleteTask.mutate(task.id),
      { alert: Alert.alert }
    );
  }, [deleteTask, task.id, task.title]);

  const handlePress = useCallback(() => {
    const options = [
      ...(done || !canComplete ? [] : ['Mark Done']),
      ...(canMarkDoneFor ? [MARK_DONE_FOR_LABEL] : []),
      ...(canSkip ? [SKIP_LABEL] : []),
      ...undoOptions.map((o) => o.label),
      'Edit',
      'Delete',
      'Cancel',
    ];
    const cancelIndex = options.length - 1;
    const destructiveIndex = options.indexOf('Delete');

    if (Platform.OS === 'ios') {
      const anchor = Platform.isPad ? findNodeHandle(cardRef.current) ?? undefined : undefined;
      ActionSheetIOS.showActionSheetWithOptions(
        { options, cancelButtonIndex: cancelIndex, destructiveButtonIndex: destructiveIndex, anchor },
        (buttonIndex) => {
          const selected = options[buttonIndex];
          if (selected === 'Mark Done') handleComplete();
          else if (selected === MARK_DONE_FOR_LABEL) handleMarkDoneFor();
          else if (selected === SKIP_LABEL) handleSkip();
          else if (selected === 'Edit') onEdit?.(task);
          else if (selected === 'Delete') handleDelete();
          else {
            const undo = undoOptions.find((o) => o.label === selected);
            if (undo) handleUndoSkip(undo.id, undo.name);
          }
        }
      );
    } else {
      // Android: use Alert as a simple action menu
      const buttons = [];
      if (!done && canComplete) {
        buttons.push({ text: 'Mark Done', onPress: handleComplete });
      }
      if (canMarkDoneFor) {
        buttons.push({ text: MARK_DONE_FOR_LABEL, onPress: handleMarkDoneFor });
      }
      if (canSkip) buttons.push({ text: SKIP_LABEL, onPress: handleSkip });
      for (const o of undoOptions) buttons.push({ text: o.label, onPress: () => handleUndoSkip(o.id, o.name) });
      buttons.push({ text: 'Edit', onPress: () => onEdit?.(task) });
      buttons.push({ text: 'Delete', style: 'destructive' as const, onPress: handleDelete });
      buttons.push({ text: 'Cancel', style: 'cancel' as const });
      Alert.alert(task.title, undefined, buttons);
    }
  }, [task, onEdit, handleComplete, handleMarkDoneFor, handleDelete, handleSkip, handleUndoSkip, undoOptions, done, canComplete, canMarkDoneFor, canSkip]);

  const renderRightActions = useCallback(
    () => (
      <TouchableOpacity
        style={[styles.completeAction, { backgroundColor: colors.taskComplete }]}
        onPress={handleComplete}
        accessible
        accessibilityRole="button"
        accessibilityLabel="Complete task"
      >
        <Text style={styles.completeActionText}>Done</Text>
      </TouchableOpacity>
    ),
    [handleComplete, colors.taskComplete, styles]
  );

  const starScale = starAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.5],
  });

  // `'*'.repeat(n)` throws RangeError for any negative value, so a bad row of
  // data used to crash the whole list rather than render a zero-star task.
  const starValue = Math.max(0, Math.floor(task.star_value ?? 0));
  const starIcons = Math.min(starValue, MAX_STAR_ICONS);

  // Schedule (schema v9): the block of a routine, when it is due, how it repeats, the streak.
  const board = task.board;
  const blockLabel = task.time_block ? `${TIME_BLOCK_LABELS[task.time_block]} routine` : null;
  const overdue = board?.overdue ?? false;
  const dueText = board ? dueLabel(task, board.day, board.today, formatHHmm, overdue) : null;
  const repeatText = repeatRule(task.recurrence) || scheduleKind(task) === 'completion' ? describeTaskRepeat(task) : null;
  const streak = streakLabel(board?.streak ?? null);

  const accessibilityLabel = [
    task.title,
    ...(blockLabel ? [blockLabel] : []),
    assigned.length > 0 ? `assigned to ${joinNames(assigned.map((m) => m.name))}` : 'unassigned',
    `${starValue} star${starValue !== 1 ? 's' : ''}`,
    skipped ? 'skipped today' : done ? 'completed today' : 'not completed',
    ...(dueText ? [dueText] : []),
    ...(repeatText ? [`repeats ${repeatText.toLowerCase()}`] : []),
    ...(streak ? [streak] : []),
    ...(completion.shared ? [sharedProgressLabel(completion)] : []),
    ...(!completion.canComplete ? [assignedToHint(activeAssigned.map((m) => m.name))] : []),
  ].join(', ');

  const content = (
    <>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          {assignedMember && (
            <View
              style={[styles.colorDot, { backgroundColor: assignedMember.color ?? colors.textTertiary }]}
            />
          )}
          <Text style={[styles.title, done && !skipped && styles.titleCompleted, skipped && styles.titleSkipped]} numberOfLines={factor > 1 ? 2 : 1}>
            {task.title}
          </Text>
        </View>
        <Animated.View
          style={[styles.stars, { transform: [{ scale: starScale }] }]}
          accessible
          accessibilityLabel={`${starValue} star${starValue !== 1 ? 's' : ''}`}
        >
          {Array.from({ length: starIcons }, (_, i) => (
            <Ionicons key={i} name="star" size={14} color={colors.warning} />
          ))}
          {starValue > MAX_STAR_ICONS && (
            <Text style={[styles.starOverflow, { color: colors.goldText }]}>x{starValue}</Text>
          )}
        </Animated.View>
      </View>

      <View style={[styles.footer, styles.footerWrap]}>
        {assigned.length > 0 && (
          <View style={styles.assignees}>
            <MemberAvatarStack members={assigned} size={20} />
            <Text style={styles.assignee} numberOfLines={1}>
              {joinNames(assigned.map((m) => m.name))}
            </Text>
          </View>
        )}
        {task.category && (
          <View style={styles.categoryBadge}>
            <Text style={styles.categoryText}>{task.category}</Text>
          </View>
        )}
        {blockLabel && task.time_block && (
          <View style={styles.categoryBadge}>
            <Text style={styles.categoryText}>{TIME_BLOCK_LABELS[task.time_block]}</Text>
          </View>
        )}
        {repeatText && (
          <View style={styles.recurrenceBadge}>
            <Text style={styles.recurrenceText}>{repeatText}</Text>
          </View>
        )}
        {skipped && <Text style={styles.progress}>Skipped today</Text>}
        {!done && dueText && (
          <View style={overdue ? [styles.dueBadge, { backgroundColor: colors.dangerLight }] : undefined}>
            <Text style={[styles.dueText, overdue && { color: colors.dangerText, fontWeight: '600' }]}>{dueText}</Text>
          </View>
        )}
        {streak && <Text style={styles.progress}>{streak}</Text>}
        {completion.shared && <Text style={styles.progress}>{sharedProgressLabel(completion)}</Text>}
        {!completion.canComplete && <Text style={styles.progress}>{assignedToHint(activeAssigned.map((m) => m.name))}</Text>}
      </View>
    </>
  );

  return (
    <Swipeable
      ref={swipeableRef}
      renderRightActions={done || !canComplete ? undefined : renderRightActions}
      overshootRight={false}
      onSwipeableOpen={(direction) => {
        if (direction === 'right') handleComplete();
      }}
    >
      <TouchableOpacity
        ref={cardRef}
        style={[styles.card, done && styles.cardCompleted]}
        onPress={handlePress}
        onLongPress={canMarkDoneFor ? handleMarkDoneFor : undefined}
        activeOpacity={0.7}
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityActions={[
          ...(canMarkDoneFor ? [{ name: 'markDoneFor', label: MARK_DONE_FOR_LABEL }] : []),
          ...(canSkip ? [{ name: 'skip', label: SKIP_LABEL }] : []),
          ...undoOptions.map((o) => ({ name: `undoSkip:${o.id}`, label: o.label })),
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'markDoneFor') handleMarkDoneFor();
          else if (e.nativeEvent.actionName === 'skip') handleSkip();
          else if (e.nativeEvent.actionName.startsWith('undoSkip:')) {
            const undo = undoOptions.find((o) => `undoSkip:${o.id}` === e.nativeEvent.actionName);
            if (undo) handleUndoSkip(undo.id, undo.name);
          }
        }}
      >
        {taskPicture(task.icon) ? (
          <View style={styles.withPicture}>
            <TaskPicture icon={task.icon} size={PICTURE_SIZE} />
            <View style={styles.besidePicture}>{content}</View>
          </View>
        ) : (
          content
        )}
      </TouchableOpacity>
    </Swipeable>
  );
}

/**
 * Memoised: the tasks list re-renders on every parent state change (filter
 * chips, form open/close) and each row otherwise re-runs its swipe/animation
 * setup. Callers must pass a stable `onEdit`.
 */
/** Horizontal room around the card for its shadow (radius 3), see styles.card. */
export const TASK_CARD_SHADOW_BLEED = 4;

export const TaskCard = React.memo(TaskCardComponent);

const makeStyles = (colors: Palette) => StyleSheet.create({
  // Small horizontal margin so the Swipeable container (overflow: hidden)
  // does not clip the card's side shadows. The Tasks screen subtracts it from
  // its side padding and adds it to the cell width, so the visible card lines
  // up as before (16pt side inset on phones).
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 16,
    marginHorizontal: TASK_CARD_SHADOW_BLEED,
    marginVertical: 6,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  cardCompleted: {
    opacity: 0.6,
  },
  // Only on a card whose task has a picture.
  withPicture: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  besidePicture: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
    flex: 1,
  },
  titleCompleted: {
    textDecorationLine: 'line-through',
    color: colors.textTertiary,
  },
  titleSkipped: {
    color: colors.textTertiary,
  },
  dueBadge: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  dueText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  stars: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
    gap: 1,
  },
  starOverflow: {
    fontSize: 12,
    fontWeight: '700',
    marginLeft: 2,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 8,
  },
  footerWrap: {
    flexWrap: 'wrap',
  },
  progress: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  assignees: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  assignee: {
    flexShrink: 1,
    fontSize: 13,
    color: colors.textSecondary,
  },
  categoryBadge: {
    backgroundColor: colors.primaryLight,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  categoryText: {
    fontSize: 12,
    color: colors.primaryDark,
  },
  recurrenceBadge: {
    backgroundColor: colors.warningLight,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  recurrenceText: {
    fontSize: 12,
    color: colors.goldText,
  },
  completeAction: {
    justifyContent: 'center',
    alignItems: 'center',
    width: 80,
    borderRadius: 12,
    marginVertical: 6,
    marginRight: TASK_CARD_SHADOW_BLEED,
  },
  completeActionText: {
    color: colors.textOnTaskComplete,
    fontWeight: '600',
    fontSize: 14,
  },
});
