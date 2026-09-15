import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { ListWithItems } from '../../hooks/queries/useListsQuery';

interface ListCardProps {
  list: ListWithItems;
}

function ListCardComponent({ list }: ListCardProps) {
  const router = useRouter();

  const handlePress = () => {
    router.push(`/list/${list.id}`);
  };

  const progressText =
    list.totalCount > 0
      ? `${list.checkedCount}/${list.totalCount} done`
      : 'No items';

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${list.name}, ${progressText}`}
      activeOpacity={0.7}
    >
      <View style={styles.content}>
        <Text style={styles.name} numberOfLines={1}>
          {list.name}
        </Text>
        <Text style={styles.progress}>{progressText}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#CCC" />
    </TouchableOpacity>
  );
}

/** Memoised — the lists screen re-renders whenever the new-list modal state changes. */
export const ListCard = React.memo(ListCardComponent);

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginHorizontal: 16,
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
