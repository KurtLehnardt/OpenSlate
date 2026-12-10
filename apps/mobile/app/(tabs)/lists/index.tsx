import { usePresented } from '../../../hooks/usePresented';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  TextInput,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useListsQuery, type ListWithItems } from '../../../hooks/queries/useListsQuery';
import { useCreateList } from '../../../hooks/mutations/useListMutations';
import { ListCard } from '../../../components/lists/ListCard';
import { ListDetail } from '../../../components/lists/ListDetail';
import { TwoPane, useTwoPane } from '../../../components/layout/TwoPane';
import { useContentStyle } from '../../../components/layout/ScreenContainer';
import { DETAIL_MIN_WIDTH } from '../../../lib/layout';
import { resolveSelection, selectionAfterDelete } from '../../../lib/selection';
import { useAppTheme, type Palette } from '../../../theme';
import { ChipSelect } from '../../../components/ui/ChipSelect';
import {
  DEFAULT_LIST_TYPE,
  LIST_TYPES,
  LIST_TYPE_FILTERS,
  LIST_TYPE_FILTER_LABELS,
  LIST_TYPE_LABELS,
  filterAfterTypeChange,
  filterListsByType,
  listTypeFilterFromLabel,
  listTypeFromLabel,
  type ListType,
  type ListTypeFilter,
} from '../../../lib/list-types';

const TYPE_OPTIONS = LIST_TYPES.map((t) => LIST_TYPE_LABELS[t]);
const FILTER_OPTIONS = LIST_TYPE_FILTERS.map((f) => LIST_TYPE_FILTER_LABELS[f]);

/**
 * The split layout starts at the expanded breakpoint (900pt: iPad landscape,
 * large Split View): master + DETAIL_MIN_WIDTH. 834pt (iPad Pro 11 portrait)
 * stays unsplit.
 */
const EXPANDED_MIN_WIDTH = 900;
const MASTER_WIDTH = EXPANDED_MIN_WIDTH - DETAIL_MIN_WIDTH;

interface ListsMasterProps {
  lists: ListWithItems[];
  isLoading: boolean;
  refetch: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Reports the first time the layout is split. */
  onSplit: () => void;
  onCreatePress: () => void;
  filter: ListTypeFilter;
  onFilterChange: (filter: ListTypeFilter) => void;
  /** True when the household has lists at all (the filter may hide them all). */
  hasAnyList: boolean;
}

/**
 * The list of lists plus its FAB. A separate component so useContentStyle and
 * useTwoPane run inside TwoPane's master pane (pane width, not window width).
 * Rows select into the detail pane only while split; otherwise they push
 * /list/[id], exactly as before.
 */
function ListsMaster({
  lists,
  isLoading,
  refetch,
  selectedId,
  onSelect,
  onSplit,
  onCreatePress,
  filter,
  onFilterChange,
  hasAnyList,
}: ListsMasterProps) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const contentStyle = useContentStyle('list');
  const { isSplit } = useTwoPane();

  useEffect(() => {
    if (isSplit) onSplit();
  }, [isSplit, onSplit]);

  const activeId = isSplit ? resolveSelection(lists.map((l) => l.id), selectedId) : null;

  const renderItem = useCallback(
    ({ item }: { item: ListWithItems }) => (
      <ListCard
        list={item}
        onPress={isSplit ? onSelect : undefined}
        selected={item.id === activeId}
      />
    ),
    [isSplit, onSelect, activeId]
  );

  const renderEmpty = () =>
    hasAnyList ? (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>No {LIST_TYPE_FILTER_LABELS[filter].toLowerCase()} lists</Text>
        <Text style={styles.emptySubtext}>Pick another type above, or tap + to create one</Text>
      </View>
    ) : (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>No lists yet</Text>
        <Text style={styles.emptySubtext}>Tap + to create your first list</Text>
      </View>
    );

  const filterRow = hasAnyList ? (
    <View style={[contentStyle, styles.filterRow]}>
      <ChipSelect
        options={FILTER_OPTIONS}
        selected={[LIST_TYPE_FILTER_LABELS[filter]]}
        multi={false}
        // Tapping the chosen chip clears it: that means "All".
        onChange={(next) => onFilterChange(listTypeFilterFromLabel(next[0]) ?? 'all')}
        allowAdd={false}
        addLabel="Add list type"
        groupLabel="Show lists of type"
      />
    </View>
  ) : null;

  return (
    <View style={styles.container}>
      {filterRow}
      <FlatList
        data={lists}
        renderItem={renderItem}
        extraData={activeId}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[contentStyle, lists.length === 0 ? styles.emptyContainer : styles.listContent]}
        ListEmptyComponent={isLoading ? null : renderEmpty}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      />

      {/* FAB */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: accent }]}
        onPress={onCreatePress}
        accessibilityRole="button"
        accessibilityLabel="Create new list"
      >
        <Text style={[styles.fabText, { color: colors.textOnAccent }]}>+</Text>
      </TouchableOpacity>
    </View>
  );
}

interface ListsDetailPaneProps {
  ids: readonly string[];
  isLoading: boolean;
  selectedId: string | null;
  /** True once the layout has been split at least once. */
  everSplit: boolean;
  onDeleted: (id: string) => void;
}

/**
 * The detail pane's content. Once the layout has been split, the ListDetail
 * stays mounted (the pane is only hidden) when the window narrows below the
 * split, so a half-typed item or name edit and the scroll position survive an
 * iPad rotation or Split View resize. Before the first split nothing is
 * mounted, so phones and unsplit iPads behave as plain push navigation.
 */
function ListsDetailPane({ ids, isLoading, selectedId, everSplit, onDeleted }: ListsDetailPaneProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { isSplit } = useTwoPane();
  const activeId = isSplit || everSplit ? resolveSelection(ids, selectedId) : null;

  if (activeId) {
    // key: a fresh pane per list, so a half-typed item or name edit never
    // carries over to the next list.
    return <ListDetail key={activeId} id={activeId} embedded onDeleted={onDeleted} />;
  }
  if (isLoading) {
    return (
      <View style={[styles.container, styles.emptyContainer]}>
        <ActivityIndicator accessibilityLabel="Loading lists" />
      </View>
    );
  }
  return (
    <View style={[styles.container, styles.emptyContainer]}>
      <Text style={styles.emptyText}>No list selected</Text>
      <Text style={styles.emptySubtext}>Create a list to see its items here</Text>
    </View>
  );
}

export default function ListsScreen() {
  const { data: lists, isLoading, refetch } = useListsQuery();
  const createList = useCreateList();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [showNewList, setShowNewList] = useState(false);
  const newListVisible = usePresented(showNewList);
  const [newListName, setNewListName] = useState('');
  const [newListType, setNewListType] = useState<ListType>(DEFAULT_LIST_TYPE);
  const [filter, setFilter] = useState<ListTypeFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [everSplit, setEverSplit] = useState(false);

  const all = useMemo(() => lists ?? [], [lists]);
  const data = useMemo(() => filterListsByType(all, filter), [all, filter]);
  const ids = useMemo(() => data.map((l) => l.id), [data]);

  // The list the detail pane showed after the last commit, with its type then.
  // If its type changes while a filter would now hide it, show all lists so
  // the pane keeps that list instead of jumping to another one.
  const lastShown = useRef<{ id: string; list_type: string } | null>(null);
  useEffect(() => {
    const next = filterAfterTypeChange(all, filter, lastShown.current);
    if (next !== filter) {
      setFilter(next);
      setSelectedId(lastShown.current?.id ?? null);
      return;
    }
    const shownId = everSplit ? resolveSelection(ids, selectedId) : null;
    const shown = shownId ? data.find((l) => l.id === shownId) : undefined;
    lastShown.current = shown ? { id: shown.id, list_type: shown.list_type } : null;
  }, [all, data, filter, ids, selectedId, everSplit]);

  const closeNewList = () => {
    setShowNewList(false);
    setNewListName('');
    setNewListType(DEFAULT_LIST_TYPE);
  };

  const handleCreateList = async () => {
    if (!newListName.trim()) return;
    const created = await createList.mutateAsync({ name: newListName.trim(), list_type: newListType });
    // Keep the new list visible: a filter for another type would hide it.
    if (filter !== 'all' && filter !== created.list_type) setFilter('all');
    closeNewList();
  };

  const handleOpenNewList = useCallback(() => {
    // Start the form on the type being browsed, so a new to-do list is a to-do list.
    setNewListType(filter === 'all' ? DEFAULT_LIST_TYPE : filter);
    setShowNewList(true);
  }, [filter]);
  const handleSelect = useCallback((id: string) => setSelectedId(id), []);
  const handleSplit = useCallback(() => setEverSplit(true), []);
  // The lists query still holds the deleted list until it refetches, so pick
  // the next selection explicitly rather than letting it resolve back to it.
  // Functional update: a late delete callback must not override a newer pick.
  const handleDeleted = useCallback(
    (id: string) => setSelectedId((p) => (p === id || p === null ? selectionAfterDelete(ids, id) : p)),
    [ids]
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top']}>
      <TwoPane
        masterWidth={MASTER_WIDTH}
        master={
          <ListsMaster
            lists={data}
            isLoading={isLoading}
            refetch={refetch}
            selectedId={selectedId}
            onSelect={handleSelect}
            onSplit={handleSplit}
            onCreatePress={handleOpenNewList}
            filter={filter}
            onFilterChange={setFilter}
            hasAnyList={all.length > 0}
          />
        }
        detail={
          <ListsDetailPane
            ids={ids}
            isLoading={isLoading}
            selectedId={selectedId}
            everSplit={everSplit}
            onDeleted={handleDeleted}
          />
        }
      />

      {/* New list modal */}
      <Modal visible={newListVisible} transparent animationType="fade" onRequestClose={closeNewList}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>New List</Text>
            <TextInput
              style={styles.modalInput}
              value={newListName}
              onChangeText={setNewListName}
              placeholder="List name"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="List name"
              autoFocus
              onSubmitEditing={handleCreateList}
            />
            <Text style={styles.modalLabel}>Type</Text>
            <ChipSelect
              options={TYPE_OPTIONS}
              selected={[LIST_TYPE_LABELS[newListType]]}
              multi={false}
              // A list always has a type: tapping the chosen chip keeps it.
              onChange={(next) => setNewListType((prev) => listTypeFromLabel(next[0]) ?? prev)}
              allowAdd={false}
              addLabel="Add list type"
              groupLabel="List type"
            />
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.modalButton}
                onPress={closeNewList}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={styles.modalButtonCancel}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: accent }]}
                onPress={handleCreateList}
                accessibilityRole="button"
                accessibilityLabel="Create list"
                disabled={!newListName.trim()}
              >
                <Text style={[styles.modalButtonPrimaryText, { color: colors.textOnAccent }]}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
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
    elevation: 6,
    zIndex: 10,
  },
  fabText: {
    fontSize: 28,
    color: colors.textOnAccent,
    fontWeight: '300',
    marginTop: -2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 24,
    width: '85%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 16,
  },
  modalInput: {
    backgroundColor: colors.background,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    minHeight: 44,
  },
  modalLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginTop: 16,
    marginBottom: 8,
  },
  filterRow: {
    paddingTop: 12,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 20,
    gap: 12,
  },
  modalButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  modalButtonCancel: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  modalButtonPrimaryText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textOnAccent,
  },
});
