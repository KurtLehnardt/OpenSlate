import React, { useMemo } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text, useTextSize } from '../ui/Text';
import { useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import type { ListWithItems } from '../../hooks/queries/useListsQuery';
import { readableOnLoose, useAppTheme, type Palette } from '../../theme';
import { listColorName, listColorOf } from '../../lib/list-colors';
import { DEFAULT_LIST_TYPE, LIST_TYPE_ICONS, LIST_TYPE_LABELS, listTypeOf } from '../../lib/list-types';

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
  const { accent, colors } = useAppTheme();
  const { roomy, factor } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['card']), [colors, roomy]);

  const handlePress = () => {
    if (onPress) {
      onPress(list.id);
      return;
    }
    router.push(`/list/${list.id}`);
  };

  const type = listTypeOf(list) ?? DEFAULT_LIST_TYPE;
  const typeLabel = LIST_TYPE_LABELS[type];

  // null: no colour, and the card is the plain one.
  const color = listColorOf(list);

  const progressText =
    list.totalCount > 0
      ? `${list.checkedCount}/${list.totalCount} done`
      : 'No items';

  return (
    <TouchableOpacity
      style={[styles.card, selected && [styles.cardSelected, { borderColor: accent }]]}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${list.name}, ${typeLabel} list, ${progressText}${color ? `, ${listColorName(color)}` : ''}`}
      accessibilityState={onPress ? { selected } : undefined}
      activeOpacity={0.7}
    >
      {color ? (
        // The list's colour, large enough to find from across a room, with the type icon on it.
        <View testID="list-color-tile" style={[styles.colorTile, { backgroundColor: color }]} accessible={false}>
          <MaterialCommunityIcons name={LIST_TYPE_ICONS[type]} size={24} color={readableOnLoose(color)} />
        </View>
      ) : null}
      <View style={styles.content}>
        <Text style={styles.name} numberOfLines={factor > 1 ? 2 : 1}>
          {list.name}
        </Text>
        <View style={styles.metaRow}>
          <View style={styles.typeBadge} accessible={false}>
            {color ? null : <MaterialCommunityIcons name={LIST_TYPE_ICONS[type]} size={14} color={colors.textSecondary} />}
            <Text style={styles.typeText}>{typeLabel}</Text>
          </View>
          <Text style={styles.progress}>{progressText}</Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={selected ? accent : colors.textDisabled} />
    </TouchableOpacity>
  );
}

/** Memoised — the lists screen re-renders whenever the new-list modal state changes. */
export const ListCard = React.memo(ListCardComponent);

const makeStyles = (colors: Palette) => StyleSheet.create({
  // No horizontal margin: the Lists screen's content style supplies the side
  // padding for the current breakpoint (16pt on phones, as before).
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    // 14 + the 2pt selection border keeps the old 16pt inset.
    padding: 14,
    marginVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
    minHeight: 56,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  cardSelected: {
    backgroundColor: colors.primaryLight,
  },
  colorTile: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  content: {
    flex: 1,
  },
  name: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 8,
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: colors.surfaceSecondary,
  },
  typeText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  progress: {
    fontSize: 13,
    color: colors.textSecondary,
  },
});
