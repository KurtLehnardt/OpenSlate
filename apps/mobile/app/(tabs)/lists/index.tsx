import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  TextInput,
  Modal,
  type ListRenderItem,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useListsQuery, type ListWithItems } from '../../../hooks/queries/useListsQuery';
import { useCreateList } from '../../../hooks/mutations/useListMutations';
import { ListCard } from '../../../components/lists/ListCard';
import { ListDetail } from '../../../components/lists/ListDetail';
import { TwoPane } from '../../../components/layout/TwoPane';
import { useContentStyle } from '../../../components/layout/ScreenContainer';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { resolveSelection, selectionAfterDelete } from '../../../lib/selection';
import { useAppTheme } from '../../../theme';

interface ListsMasterProps {
  lists: ListWithItems[];
  isLoading: boolean;
  refetch: () => void;
  renderItem: ListRenderItem<ListWithItems>;
  selectedId: string | null;
  onCreatePress: () => void;
}

/**
 * The list of lists plus its FAB. A separate component so useContentStyle runs
 * inside TwoPane's master pane and pads for the pane's width, not the window's.
 */
function ListsMaster({ lists, isLoading, refetch, renderItem, selectedId, onCreatePress }: ListsMasterProps) {
  const { accent } = useAppTheme();
  const contentStyle = useContentStyle('list');

  const renderEmpty = () => (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>No lists yet</Text>
      <Text style={styles.emptySubtext}>Tap + to create your first list</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <FlatList
        data={lists}
        renderItem={renderItem}
        extraData={selectedId}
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
        <Text style={styles.fabText}>+</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function ListsScreen() {
  const { data: lists, isLoading, refetch } = useListsQuery();
  const createList = useCreateList();
  const { accent } = useAppTheme();
  const { breakpoint } = useBreakpoint();
  const [showNewList, setShowNewList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Master/detail only at expanded window widths (>= 900pt: iPad landscape,
  // large Split View). Compact and medium push /list/[id] as before.
  const expanded = breakpoint === 'expanded';
  const data = useMemo(() => lists ?? [], [lists]);
  const ids = useMemo(() => data.map((l) => l.id), [data]);
  const activeId = expanded ? resolveSelection(ids, selectedId) : null;

  const handleCreateList = async () => {
    if (!newListName.trim()) return;
    await createList.mutateAsync(newListName.trim());
    setNewListName('');
    setShowNewList(false);
  };

  const handleOpenNewList = useCallback(() => setShowNewList(true), []);
  const handleSelect = useCallback((id: string) => setSelectedId(id), []);
  // The lists query still holds the deleted list until it refetches, so pick
  // the next selection explicitly rather than letting it resolve back to it.
  const handleDeleted = useCallback(
    (id: string) => setSelectedId(selectionAfterDelete(ids, id)),
    [ids]
  );

  const renderItem = useCallback(
    ({ item }: { item: ListWithItems }) => (
      <ListCard
        list={item}
        onPress={expanded ? handleSelect : undefined}
        selected={item.id === activeId}
      />
    ),
    [expanded, handleSelect, activeId]
  );

  const master = (
    <ListsMaster
      lists={data}
      isLoading={isLoading}
      refetch={refetch}
      renderItem={renderItem}
      selectedId={activeId}
      onCreatePress={handleOpenNewList}
    />
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      {expanded ? (
        <TwoPane
          master={master}
          detail={
            activeId ? (
              // key: a fresh pane per list, so a half-typed item or name edit
              // never carries over to the next list.
              <ListDetail key={activeId} id={activeId} embedded onDeleted={handleDeleted} />
            ) : (
              <View style={[styles.container, styles.emptyContainer]}>
                <Text style={styles.emptyText}>No list selected</Text>
                <Text style={styles.emptySubtext}>Create a list to see its items here</Text>
              </View>
            )
          }
        />
      ) : (
        master
      )}

      {/* New list modal */}
      <Modal visible={showNewList} transparent animationType="fade" onRequestClose={() => setShowNewList(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>New List</Text>
            <TextInput
              style={styles.modalInput}
              value={newListName}
              onChangeText={setNewListName}
              placeholder="List name"
              accessibilityLabel="List name"
              autoFocus
              onSubmitEditing={handleCreateList}
            />
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.modalButton}
                onPress={() => {
                  setShowNewList(false);
                  setNewListName('');
                }}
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
                <Text style={styles.modalButtonPrimaryText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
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
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 6,
    zIndex: 10,
  },
  fabText: {
    fontSize: 28,
    color: '#FFF',
    fontWeight: '300',
    marginTop: -2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 24,
    width: '85%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 16,
  },
  modalInput: {
    backgroundColor: '#F8F9FA',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 44,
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
    color: '#666',
  },
  modalButtonPrimaryText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFF',
  },
});
