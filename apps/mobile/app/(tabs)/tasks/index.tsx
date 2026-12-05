import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, RefreshControl, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLayoutWidth } from '../../../hooks/useLayoutWidth';
import { breakpoint, getColumns, maxContentWidth, sidePadding } from '../../../lib/layout';
import { useContentStyle } from '../../../components/layout/ScreenContainer';
import { useTasksQuery } from '../../../hooks/queries/useTasksQuery';
import { useHousehold } from '../../../contexts/HouseholdContext';
import { useAppTheme } from '../../../theme';
import { TaskCard, TASK_CARD_SHADOW_BLEED } from '../../../components/tasks/TaskCard';
import { TaskForm } from '../../../components/tasks/TaskForm';
import type { TaskWithCompletions } from '../../../hooks/queries/useTasksQuery';

type Filter = 'mine' | 'all' | string;

/** Minimum task card width; more columns appear as the screen widens. */
const MIN_CARD_WIDTH = 340;
/** Space between grid columns. */
const COLUMN_GAP = 12;

export default function TasksScreen() {
  const { data: tasks, isLoading, refetch } = useTasksQuery();
  const { currentMember } = useHousehold();
  const { accent } = useAppTheme();
  const [filter, setFilter] = useState<Filter>('all');
  const [showForm, setShowForm] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskWithCompletions | null>(null);

  // Grid sizing from the screen's measured width (correct in Split View and
  // Slide Over), mirroring useContentStyle('wide'): capped, then side-padded.
  const [width, onLayout] = useLayoutWidth();
  const contentStyle = useContentStyle('wide');
  const padding = sidePadding(breakpoint(width));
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

  const columnWrapperStyle = useMemo(() => ({ gap: COLUMN_GAP - bleed * 2 }), [bleed]);

  // Fixed-width cells so a lone card in the last row keeps its column width.
  const renderItem = useCallback(
    ({ item }: { item: TaskWithCompletions }) =>
      cellWidth === undefined ? (
        <TaskCard task={item} onEdit={handleEdit} />
      ) : (
        <View style={{ width: cellWidth }}>
          <TaskCard task={item} onEdit={handleEdit} />
        </View>
      ),
    [handleEdit, cellWidth]
  );

  const renderEmpty = () => (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>No tasks yet</Text>
      <Text style={styles.emptySubtext}>Tap + to create your first task</Text>
    </View>
  );

  return (
    <SafeAreaView style={{flex: 1}} edges={['top']}>
    <View style={styles.container} onLayout={onLayout}>
      {/* Filter bar: scrolls sideways when the categories outgrow the width. */}
      <View style={styles.filterBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.filterBar, { paddingHorizontal: padding }]}
          accessibilityRole="tablist"
        >
          <TouchableOpacity
            style={[styles.filterChip, filter === 'mine' && { backgroundColor: accent }]}
            onPress={() => setFilter('mine')}
            accessibilityRole="tab"
            accessibilityLabel="My Tasks"
            accessibilityState={{ selected: filter === 'mine' }}
          >
            <Text style={[styles.filterText, filter === 'mine' && styles.filterTextActive]}>My Tasks</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.filterChip, filter === 'all' && { backgroundColor: accent }]}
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
              style={[styles.filterChip, filter === cat && { backgroundColor: accent }]}
              onPress={() => setFilter(cat)}
              accessibilityRole="tab"
              accessibilityLabel={`Category: ${cat}`}
              accessibilityState={{ selected: filter === cat }}
            >
              <Text style={[styles.filterText, filter === cat && styles.filterTextActive]}>{cat}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* numColumns cannot change on a mounted FlatList: key={cols} remounts it. */}
      <FlatList
        key={`cols-${cols}`}
        data={filteredTasks}
        renderItem={renderItem}
        numColumns={cols}
        columnWrapperStyle={cols > 1 ? columnWrapperStyle : undefined}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[contentStyle, listPadding, filteredTasks.length === 0 ? styles.emptyContainer : styles.listContent]}
        ListEmptyComponent={isLoading ? null : renderEmpty}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      />

      {/* FAB */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: accent }]}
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
  filterBarWrap: {
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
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
    backgroundColor: '#F0F0F0',
    minHeight: 44,
    justifyContent: 'center',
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
