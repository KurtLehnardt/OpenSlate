import React, { useRef } from 'react';
import { View, Text, StyleSheet, Animated, AccessibilityInfo } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import type { TaskWithCompletions } from '../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useCompleteTask } from '../../hooks/mutations/useTaskMutations';

interface TaskCardProps {
  task: TaskWithCompletions;
}

export function TaskCard({ task }: TaskCardProps) {
  const { members } = useHousehold();
  const completeTask = useCompleteTask();
  const swipeableRef = useRef<Swipeable>(null);
  const starAnim = useRef(new Animated.Value(0)).current;

  const assignedMember = members.find((m) => m.id === task.assigned_member_id);

  const handleComplete = async () => {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    // Star animation
    Animated.sequence([
      Animated.timing(starAnim, { toValue: 1, duration: 300, useNativeDriver: true }),
      Animated.timing(starAnim, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start();

    completeTask.mutate(task);
    swipeableRef.current?.close();
  };

  const renderRightActions = () => (
    <View style={styles.completeAction} accessible accessibilityLabel="Complete task">
      <Text style={styles.completeActionText}>Done</Text>
    </View>
  );

  const starScale = starAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.5],
  });

  const accessibilityLabel = [
    task.title,
    assignedMember ? `assigned to ${assignedMember.name}` : 'unassigned',
    `${task.star_value} star${task.star_value !== 1 ? 's' : ''}`,
    task.isCompletedToday ? 'completed today' : 'not completed',
  ].join(', ');

  return (
    <Swipeable
      ref={swipeableRef}
      renderRightActions={task.isCompletedToday ? undefined : renderRightActions}
      onSwipeableOpen={(direction) => {
        if (direction === 'right') handleComplete();
      }}
    >
      <View
        style={[styles.card, task.isCompletedToday && styles.cardCompleted]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {assignedMember && (
              <View
                style={[styles.colorDot, { backgroundColor: assignedMember.color ?? '#999' }]}
                accessibilityLabel={`Color: ${assignedMember.color}`}
              />
            )}
            <Text style={[styles.title, task.isCompletedToday && styles.titleCompleted]} numberOfLines={1}>
              {task.title}
            </Text>
          </View>
          <Animated.Text
            style={[styles.stars, { transform: [{ scale: starScale }] }]}
            accessibilityLabel={`${task.star_value} stars`}
          >
            {'*'.repeat(task.star_value)}
          </Animated.Text>
        </View>

        <View style={styles.footer}>
          {assignedMember && (
            <Text style={styles.assignee} numberOfLines={1}>
              {assignedMember.name}
            </Text>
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
        </View>
      </View>
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginHorizontal: 16,
    marginVertical: 6,
    shadowColor: '#000',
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
    color: '#1A1A1A',
    flex: 1,
  },
  titleCompleted: {
    textDecorationLine: 'line-through',
    color: '#999',
  },
  stars: {
    fontSize: 16,
    color: '#F5A623',
    marginLeft: 8,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 8,
  },
  assignee: {
    fontSize: 13,
    color: '#666',
  },
  categoryBadge: {
    backgroundColor: '#E8F0FE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  categoryText: {
    fontSize: 12,
    color: '#1967D2',
  },
  recurrenceBadge: {
    backgroundColor: '#FEF3E0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  recurrenceText: {
    fontSize: 12,
    color: '#E65100',
  },
  completeAction: {
    backgroundColor: '#34C759',
    justifyContent: 'center',
    alignItems: 'center',
    width: 80,
    borderRadius: 12,
    marginVertical: 6,
    marginRight: 16,
  },
  completeActionText: {
    color: '#FFF',
    fontWeight: '600',
    fontSize: 14,
  },
});
