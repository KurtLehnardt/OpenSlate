import React, { useRef } from 'react';
import { View, Text, StyleSheet, Animated, AccessibilityInfo, TouchableOpacity, ActionSheetIOS, Platform, Alert } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import type { TaskWithCompletions } from '../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useCompleteTask, useDeleteTask } from '../../hooks/mutations/useTaskMutations';

interface TaskCardProps {
  task: TaskWithCompletions;
  onEdit?: (task: TaskWithCompletions) => void;
}

export function TaskCard({ task, onEdit }: TaskCardProps) {
  const { members } = useHousehold();
  const completeTask = useCompleteTask();
  const deleteTask = useDeleteTask();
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

  const handleDelete = () => {
    Alert.alert('Delete Task', `Are you sure you want to delete "${task.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteTask.mutate(task.id) },
    ]);
  };

  const handlePress = () => {
    const options = task.isCompletedToday
      ? ['Edit', 'Delete', 'Cancel']
      : ['Mark Done', 'Edit', 'Delete', 'Cancel'];
    const cancelIndex = options.length - 1;
    const destructiveIndex = options.indexOf('Delete');

    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options, cancelButtonIndex: cancelIndex, destructiveButtonIndex: destructiveIndex },
        (buttonIndex) => {
          const selected = options[buttonIndex];
          if (selected === 'Mark Done') handleComplete();
          else if (selected === 'Edit') onEdit?.(task);
          else if (selected === 'Delete') handleDelete();
        }
      );
    } else {
      // Android: use Alert as a simple action menu
      const buttons = [];
      if (!task.isCompletedToday) {
        buttons.push({ text: 'Mark Done', onPress: handleComplete });
      }
      buttons.push({ text: 'Edit', onPress: () => onEdit?.(task) });
      buttons.push({ text: 'Delete', style: 'destructive' as const, onPress: handleDelete });
      buttons.push({ text: 'Cancel', style: 'cancel' as const });
      Alert.alert(task.title, undefined, buttons);
    }
  };

  const renderRightActions = () => (
    <TouchableOpacity
      style={styles.completeAction}
      onPress={handleComplete}
      accessible
      accessibilityRole="button"
      accessibilityLabel="Complete task"
    >
      <Text style={styles.completeActionText}>Done</Text>
    </TouchableOpacity>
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
      overshootRight={false}
      onSwipeableOpen={(direction) => {
        if (direction === 'right') handleComplete();
      }}
    >
      <TouchableOpacity
        style={[styles.card, task.isCompletedToday && styles.cardCompleted]}
        onPress={handlePress}
        activeOpacity={0.7}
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
      </TouchableOpacity>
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
