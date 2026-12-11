import React, { useRef, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, Animated, TouchableOpacity, ActionSheetIOS, Platform, Alert, findNodeHandle } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { TaskWithCompletions } from '../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useCompleteTask, useDeleteTask } from '../../hooks/mutations/useTaskMutations';
import { useAppTheme, type Palette } from '../../theme';
import { assignedIds, joinNames, membersFor } from '../../lib/member-assign';
import { assignedToHint, completionState, sharedProgressLabel } from '../../lib/tasks-segment';
import { canMarkDoneForAnyone, markDoneRoute, markDoneTargets } from '../../lib/mark-done-for';
import { MemberAvatarStack } from '../household/MemberAvatarStack';

/** Stars rendered as icons before falling back to a "xN" multiplier. */
const MAX_STAR_ICONS = 5;
const MARK_DONE_FOR_LABEL = 'Mark done for…';

interface TaskCardProps {
  task: TaskWithCompletions;
  onEdit?: (task: TaskWithCompletions) => void;
  /**
   * Opens "Mark done for…" (long press, the overflow action, or plain Mark Done
   * on a task the viewer is not assigned to); `preselectId` is the sole
   * assignee, if any. Omit to hide it. Must be stable.
   */
  onMarkDoneFor?: (task: TaskWithCompletions, preselectId?: string | null) => void;
}

function TaskCardComponent({ task, onEdit, onMarkDoneFor }: TaskCardProps) {
  const { members, currentMember } = useHousehold();
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const completeTask = useCompleteTask();
  const deleteTask = useDeleteTask();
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
  const canComplete = completion.canComplete;
  const activeAssigned = React.useMemo(
    () => assigned.filter((m) => activeIds.includes(m.id)),
    [assigned, activeIds]
  );

  // "Mark done for…" is offered while someone can still be credited, also to a
  // viewer who may not complete a shared task themselves (a parent's profile).
  const canMarkDoneFor = React.useMemo(
    () => !!onMarkDoneFor && canMarkDoneForAnyone(markDoneTargets(task, members, currentMember?.id)),
    [onMarkDoneFor, task, members, currentMember?.id]
  );
  const handleMarkDoneFor = useCallback(() => {
    if (canMarkDoneFor) onMarkDoneFor?.(task);
  }, [canMarkDoneFor, onMarkDoneFor, task]);
  // Plain Mark Done on a chore assigned to someone else must not credit the
  // viewer (a parent on a child's task): it opens "Mark done for…" instead,
  // with the sole assignee preselected.
  const route = React.useMemo(
    () => markDoneRoute(task, currentMember?.id, activeIds),
    [task, currentMember?.id, activeIds]
  );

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

  const handleDelete = useCallback(() => {
    Alert.alert('Delete Task', `Are you sure you want to delete "${task.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteTask.mutate(task.id) },
    ]);
  }, [deleteTask, task.id, task.title]);

  const handlePress = useCallback(() => {
    const options = [
      ...(done || !canComplete ? [] : ['Mark Done']),
      ...(canMarkDoneFor ? [MARK_DONE_FOR_LABEL] : []),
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
          else if (selected === 'Edit') onEdit?.(task);
          else if (selected === 'Delete') handleDelete();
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
      buttons.push({ text: 'Edit', onPress: () => onEdit?.(task) });
      buttons.push({ text: 'Delete', style: 'destructive' as const, onPress: handleDelete });
      buttons.push({ text: 'Cancel', style: 'cancel' as const });
      Alert.alert(task.title, undefined, buttons);
    }
  }, [task, onEdit, handleComplete, handleMarkDoneFor, handleDelete, done, canComplete, canMarkDoneFor]);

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

  const accessibilityLabel = [
    task.title,
    assigned.length > 0 ? `assigned to ${joinNames(assigned.map((m) => m.name))}` : 'unassigned',
    `${starValue} star${starValue !== 1 ? 's' : ''}`,
    done ? 'completed today' : 'not completed',
    ...(completion.shared ? [sharedProgressLabel(completion)] : []),
    ...(!canComplete ? [assignedToHint(activeAssigned.map((m) => m.name))] : []),
  ].join(', ');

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
        accessibilityActions={canMarkDoneFor ? [{ name: 'markDoneFor', label: MARK_DONE_FOR_LABEL }] : undefined}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'markDoneFor') handleMarkDoneFor();
        }}
      >
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {assignedMember && (
              <View
                style={[styles.colorDot, { backgroundColor: assignedMember.color ?? colors.textTertiary }]}
              />
            )}
            <Text style={[styles.title, done && styles.titleCompleted]} numberOfLines={1}>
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

        <View style={styles.footer}>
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
          {task.recurrence && (
            <View style={styles.recurrenceBadge}>
              <Text style={styles.recurrenceText}>{task.recurrence}</Text>
            </View>
          )}
          {completion.shared && <Text style={styles.progress}>{sharedProgressLabel(completion)}</Text>}
          {!canComplete && <Text style={styles.progress}>{assignedToHint(activeAssigned.map((m) => m.name))}</Text>}
        </View>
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
