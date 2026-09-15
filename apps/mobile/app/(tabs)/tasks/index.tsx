import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, RefreshControl, Platform } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTasksQuery } from '../../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../../contexts/HouseholdContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { TaskCard } from '../../../components/tasks/TaskCard';
import { TaskForm } from '../../../components/tasks/TaskForm';
import type { TaskWithCompletions } from '../../../hooks/queries/useTasksQuery';

type Filter = 'mine' | 'all' | string;

const TAB_BAR_HEIGHT = 49;

export default function TasksScreen() {
  const { data: tasks, isLoading, refetch } = useTasksQuery();
  const { currentMember } = useHousehold();
  const { accent } = useTheme();
  const insets = useSafeAreaInsets();
  const fabBottom = Platform.OS === 'ios' ? TAB_BAR_HEIGHT + insets.bottom + 16 : 24;
  const [filter, setFilter] = useState<Filter>('all');
  const [showForm, setShowForm] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskWithCompletions | null>(null);

  // Collect unique categories from tasks
  const categories = useMemo(() => {
    if (!tasks) return [];
    const cats = new Set(tasks.map((t) => t.category).filter(Boolean));
    return Array.from(cats) as string[];
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    if (!tasks) return [];
    if (filter === 'mine') {
      return tasks.filter((t) => t.assigned_member_id === currentMember?.id);
    }
    if (filter !== 'all') {
      // Filter by category
      return tasks.filter((t) => t.category === filter);
    }
    return tasks;
  }, [tasks, filter, currentMember?.id]);

  // Stable identities: TaskCard is memoised, so a fresh arrow here would
  // re-render every row on each filter change and on the 60s clock tick.
  const handleEdit = useCallback((task: TaskWithCompletions) => {
    setEditingTask(task);
    setShowForm(true);
  }, []);

  const handleCloseForm = useCallback(() => {
    setShowForm(false);
    setEditingTask(null);
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: TaskWithCompletions }) => <TaskCard task={item} onEdit={handleEdit} />,
    [handleEdit]
  );

  const renderEmpty = () => (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>No tasks yet</Text>
      <Text style={styles.emptySubtext}>Tap + to create your first task</Text>
    </View>
  );

  return (
    <SafeAreaView style={{flex: 1}} edges={['top']}>
    <View style={styles.container}>
      {/* Filter bar */}
      <View style={styles.filterBar} accessibilityRole="tablist">
        <TouchableOpacity
          style={[styles.filterChip, filter === 'mine' && [styles.filterChipActive, { backgroundColor: accent }]]}
          onPress={() => setFilter('mine')}
          accessibilityRole="tab"
          accessibilityLabel="My Tasks"
          accessibilityState={{ selected: filter === 'mine' }}
        >
          <Text style={[styles.filterText, filter === 'mine' && styles.filterTextActive]}>My Tasks</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.filterChip, filter === 'all' && [styles.filterChipActive, { backgroundColor: accent }]]}
          onPress={() => setFilter('all')}
          accessibilityRole="tab"
          accessibilityLabel="All tasks"
          accessibilityState={{ selected: filter === 'all' }}
        >
          <Text style={[styles.filterText, filter === 'all' && styles.filterTextActive]}>All</Text>
        </TouchableOpacity>
        {categories.map((cat) => (
          <TouchableOpacity
            key={cat}
            style={[styles.filterChip, filter === cat && [styles.filterChipActive, { backgroundColor: accent }]]}
            onPress={() => setFilter(cat)}
            accessibilityRole="tab"
            accessibilityLabel={`Category: ${cat}`}
            accessibilityState={{ selected: filter === cat }}
          >
            <Text style={[styles.filterText, filter === cat && styles.filterTextActive]}>{cat}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <FlatList
        data={filteredTasks}
        renderItem={renderItem}
        keyExtractor={(item) => item.id}
        contentContainerStyle={filteredTasks.length === 0 ? styles.emptyContainer : styles.listContent}
        ListEmptyComponent={isLoading ? null : renderEmpty}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      />

      {/* FAB */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: accent, bottom: fabBottom }]}
        onPress={() => { setEditingTask(null); setShowForm(true); }}
        accessibilityRole="button"
        accessibilityLabel="Create new task"
      >
        <Text style={styles.fabText}>+</Text>
      </TouchableOpacity>

      <TaskForm visible={showForm} onClose={handleCloseForm} editTask={editingTask} />
    </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  filterBar: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F0F0F0',
    minHeight: 44,
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: '#3B82F6',
  },
  filterText: {
    fontSize: 14,
    color: '#666',
  },
  filterTextActive: {
    color: '#FFF',
    fontWeight: '600',
  },
  listContent: {
    paddingVertical: 8,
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
    color: '#999',
  },
  emptySubtext: {
    fontSize: 14,
    color: '#BBB',
    marginTop: 4,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#3B82F6',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 5,
  },
  fabText: {
    fontSize: 28,
    color: '#FFF',
    fontWeight: '300',
    marginTop: -2,
  },
});
