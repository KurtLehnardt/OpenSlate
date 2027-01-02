import React, { useMemo } from 'react';
import { TouchableOpacity, View, StyleSheet } from 'react-native';
import { Text, useTextSize } from '../ui/Text';
import { TEXT_SCALE } from '../../lib/text-size';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, withAlpha, type Palette } from '../../theme';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { cellLines, cellSentence, emptyCellLabel, type DishView } from '../../lib/meal-sheet';
import { filteredOutCellLabel } from '../../lib/meal-members';
import type { AssignableMember } from '../../lib/member-assign';
import { MemberAvatarStack } from '../household/MemberAvatarStack';
import type { MealType } from '@skylite/shared';

interface MealCellProps {
  /** The slot's dishes in order (lib/meal-sheet.ts dishViews), each with its diet problem. Empty or absent: an empty cell. */
  dishes?: readonly Pick<DishView, 'id' | 'title' | 'problem' | 'repeat'>[];
  date: string;
  /** "Tuesday 23 December" (lib/dates.ts dayKeyLabel), for the label. */
  dayLabel: string;
  mealType: MealType;
  /** An empty cell: opens the picker. */
  onAddMeal: (date: string, mealType: MealType) => void;
  /** A filled cell: opens the meal sheet. */
  onOpenMeal: (date: string, mealType: MealType) => void;
  /** The household's name for the category (lib/meal-plan/categories.ts), for the label. */
  categoryName: string;
  /** The category's theme colour, drawn as an edge stripe (graphics only; the name is always spoken). */
  stripeColor: string;
  /** Who the meal is for: its active members, in its order. Empty or absent: the whole family (no avatars). */
  members?: readonly AssignableMember[];
  /** The slot holds a meal the grid's member filter leaves out: no dishes are shown, and it is never offered as empty. */
  filteredOut?: boolean;
  /** One sentence per repeating meal on the day (lib/meal-repeat.ts repeatSentence), read after who it is for. */
  repeats?: readonly string[];
}

/**
 * One slot of the meal grid (docs/specs/meal-planner-depth.md 10.1, 10.5).
 * Regular width lists up to three dishes, then "+N more"; compact shows the
 * first dish on up to two lines and a "+N" badge. The diet badge shows when
 * any linked dish breaks a restriction, and the cell reads as one sentence
 * that ends with a warning per flagged dish.
 */
function MealCellComponent({
  dishes,
  date,
  dayLabel,
  mealType,
  onAddMeal,
  onOpenMeal,
  categoryName,
  stripeColor,
  members,
  filteredOut = false,
  repeats,
}: MealCellProps) {
  const { breakpoint } = useBreakpoint();
  const roomy = breakpoint !== 'compact';
  const { colors } = useAppTheme();
  const { roomy: airy } = useTextSize();
  // A phone's four columns have no room for larger words or more padding: its cells stay as they are. On an iPad the
  // least height stays 60 with roomy spacing too: with the suggestion above the week, six whole days fit 1024x768.
  const styles = useMemo(() => (roomy ? airy(makeStyles(colors), ['cell']) : makeStyles(colors)), [colors, airy, roomy]);
  const cap = roomy ? undefined : TEXT_SCALE.normal;

  // Planned, but not for the members the grid is filtered by (10.1). Tapping opens the meal, never the picker,
  // because planning the slot again would replace that meal.
  if (filteredOut) {
    return (
      <TouchableOpacity
        style={[styles.cell, roomy && styles.cellRoomy, styles.otherCell]}
        onPress={() => onOpenMeal(date, mealType)}
        accessibilityRole="button"
        accessibilityLabel={filteredOutCellLabel(categoryName, dayLabel)}
        accessibilityHint="Opens the meal"
      >
        <Text maxTextScale={cap} style={[styles.otherText, roomy && styles.textRoomy]} numberOfLines={2}>
          For others
        </Text>
      </TouchableOpacity>
    );
  }

  if (!dishes || dishes.length === 0) {
    return (
      <TouchableOpacity
        style={[styles.cell, roomy && styles.cellRoomy, styles.emptyCell]}
        onPress={() => onAddMeal(date, mealType)}
        accessibilityRole="button"
        accessibilityLabel={emptyCellLabel(categoryName, dayLabel)}
      >
        <Text maxTextScale={cap} style={[styles.addText, roomy && styles.textRoomy]}>+ Add</Text>
      </TouchableOpacity>
    );
  }

  const { lines, moreText } = cellLines(dishes.map((d) => d.title), roomy);
  const flagged = dishes.some((d) => d.problem);

  return (
    <TouchableOpacity
      style={[styles.cell, roomy ? styles.cellRoomy : styles.cellPhone, styles.filledCell, styles.stripe, { borderLeftColor: stripeColor }]}
      onPress={() => onOpenMeal(date, mealType)}
      accessibilityRole="button"
      accessibilityLabel={cellSentence(categoryName, dayLabel, dishes, (members ?? []).map((m) => m.name), repeats)}
      accessibilityHint="Opens the meal"
    >
      {lines.map((title, i) => {
        // A phone's column is narrow: a single long word gets smaller rather than broken in the middle.
        const oneWord = !roomy && !/\s/.test(title.trim());
        return (
          <View key={`${i}-${title}`} style={styles.line}>
            {dishes[i]?.repeat ? (
              // A dish from a repeating meal: the glyph, never colour alone (10.5); the sentence says it in words.
              <Ionicons name="repeat" size={roomy ? 13 : 11} color={colors.successText} testID="meal-cell-repeat" />
            ) : null}
            <Text
              maxTextScale={cap}
              style={[styles.mealTitle, roomy && styles.textRoomy]}
              numberOfLines={oneWord || (roomy && lines.length > 1) ? 1 : 2}
              adjustsFontSizeToFit={oneWord || undefined}
              // Below three quarters of 13pt the name is hard to read; a longer one ends in "…".
              minimumFontScale={oneWord ? 0.75 : undefined}
            >
              {title}
            </Text>
          </View>
        );
      })}
      {moreText ? (
        <View style={roomy ? undefined : styles.countBadge}>
          <Text maxTextScale={cap} style={roomy ? styles.moreText : styles.countText} numberOfLines={1}>
            {moreText}
          </Text>
        </View>
      ) : null}
      {members && members.length > 0 ? (
        // The cell's sentence names the members ("For Ann and Bo."), so the avatars are not read again.
        <View style={styles.avatars} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID="meal-cell-avatars">
          <MemberAvatarStack members={members} size={roomy ? 22 : 18} max={3} />
        </View>
      ) : null}
      {flagged ? (
        <View style={styles.badge} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Ionicons name="warning" size={12} color={colors.textPrimary} />
          <Text maxTextScale={cap} style={styles.badgeText} numberOfLines={1}>
            Check diet
          </Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

/** Memoised — the meal grid renders 28 cells and the parent re-renders on every
 *  week change, picker toggle and keystroke in the custom-meal field. */
export const MealCell = React.memo(MealCellComponent);

const makeStyles = (colors: Palette) => StyleSheet.create({
  cell: {
    flex: 1,
    minHeight: 56,
    borderRadius: 8,
    padding: 8,
    marginHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // A phone's four columns are about 80pt: less padding at the sides leaves room for a word.
  cellPhone: {
    paddingHorizontal: 4,
  },
  // Low enough that seven rows fit a 1024x768 iPad; the rows grow where there is room (app/(tabs)/meals).
  cellRoomy: {
    minHeight: 60,
  },
  textRoomy: {
    fontSize: 15,
  },
  emptyCell: {
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
  },
  filledCell: {
    backgroundColor: colors.successLight,
    borderWidth: 1,
    borderColor: withAlpha(colors.success, 0.4),
  },
  stripe: { borderLeftWidth: 4 },
  otherCell: {
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  otherText: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  avatars: { marginTop: 4 },
  addText: {
    fontSize: 14,
    color: colors.textTertiary,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: colors.warningLight,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    maxWidth: '100%',
  },
  mealTitle: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '500',
    color: colors.successText,
    textAlign: 'center',
  },
  moreText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.successText,
    marginTop: 2,
  },
  countBadge: {
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  countText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
  },
});
