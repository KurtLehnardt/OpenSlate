import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { ListWithItems } from '../../hooks/queries/useListsQuery';
import { useAppTheme } from '../../theme';

interface ListCardProps {
  list: ListWithItems;
  /**
   * Overrides the default navigation (push /list/[id]). The Lists tab passes
   * this at expanded widths to select the list into its detail pane. Must be
   * referentially stable, or the memo below is a no-op.
   */
  onPress?: (id: string) => void;
  /** Highlights the card as the list shown in the detail pane. */
  selected?: boolean;
}

function ListCardComponent({ list, onPress, selected = false }: ListCardProps) {
  const router = useRouter();
  const { accent } = useAppTheme();

  const handlePress = () => {
    if (onPress) {
      onPress(list.id);
      return;
    }
    router.push(`/list/${list.id}`);
  };

  const progressText =
    list.totalCount > 0
      ? `${list.checkedCount}/${list.totalCount} done`
      : 'No items';

  return (
    <TouchableOpacity
      style={[styles.card, selected && [styles.cardSelected, { borderColor: accent }]]}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${list.name}, ${progressText}`}
      accessibilityState={onPress ? { selected } : undefined}
      activeOpacity={0.7}
    >
      <View style={styles.content}>
        <Text style={styles.name} numberOfLines={1}>
          {list.name}
        </Text>
        <Text style={styles.progress}>{progressText}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={selected ? accent : '#CCC'} />
    </TouchableOpacity>
  );
}

/** Memoised — the lists screen re-renders whenever the new-list modal state changes. */
export const ListCard = React.memo(ListCardComponent);

const styles = StyleSheet.create({
  // No horizontal margin: the Lists screen's content style supplies the side
  // padding for the current breakpoint (16pt on phones, as before).
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    // 14 + the 2pt selection border keeps the old 16pt inset.
    padding: 14,
    marginVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
    minHeight: 56,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  cardSelected: {
    backgroundColor: '#F5F8FF',
  },
  content: {
    flex: 1,
  },
  name: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  progress: {
    fontSize: 13,
    color: '#888',
    marginTop: 2,
  },
});
