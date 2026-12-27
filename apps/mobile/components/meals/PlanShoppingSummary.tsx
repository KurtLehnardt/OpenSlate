import React, { useMemo } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import type { ReviewOptions, ShoppingPreview } from '../../lib/meal-plan/review';
import { ToggleRow } from './PlanOptionsPanel';
import { ListColorDot } from '../lists/ListColorDot';
import { listColorName, listColorOf } from '../../lib/list-colors';

interface ShoppingListChoice {
  id: string;
  name: string;
  color?: string | null;
}

interface Props {
  options: ReviewOptions;
  onChange: (patch: Partial<ReviewOptions>) => void;
  /** Shopping lists only (lib/list-types shoppingListsOnly). */
  lists: readonly ShoppingListChoice[];
  preview: ShoppingPreview;
  /** Number of meals the plan would write, for the empty state. */
  busy: boolean;
}

function Section({ title, lines, styles }: { title: string; lines: readonly string[]; styles: ReturnType<typeof makeStyles> }) {
  if (lines.length === 0) return null;
  return (
    <View style={styles.section} accessible accessibilityLabel={`${title}: ${lines.join('. ')}`}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {lines.map((line, i) => (
        <Text key={`${i}-${line}`} style={styles.line}>
          {line}
        </Text>
      ))}
    </View>
  );
}

/** Calendar and grocery toggles, the target shopping list, and what would be bought. */
export function PlanShoppingSummary({ options, onChange, lists, preview, busy }: Props) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  return (
    <View style={styles.panel}>
      <ToggleRow label="Add to calendar" value={options.calendar} onValueChange={(calendar) => onChange({ calendar })} />
      <ToggleRow
        label="Build grocery list"
        value={options.groceries}
        onValueChange={(groceries) => onChange({ groceries })}
        disabled={lists.length === 0}
      />

      {options.groceries && lists.length === 0 ? (
        <Text style={styles.line}>There is no shopping list yet. Make one on the Lists tab to build a grocery list.</Text>
      ) : null}

      {options.groceries && lists.length > 0 ? (
        <>
          <Text style={styles.heading}>Shopping list</Text>
          <View style={styles.chips}>
            {lists.map((list) => {
              const selected = list.id === options.listId;
              const color = listColorOf(list);
              return (
                <TouchableOpacity
                  key={list.id}
                  style={[
                    styles.chip,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    selected && { backgroundColor: accent, borderColor: accent },
                  ]}
                  onPress={() => onChange({ listId: list.id })}
                  accessibilityRole="button"
                  accessibilityLabel={`Shopping list ${list.name}${color ? `, ${listColorName(color)}` : ''}`}
                  accessibilityState={{ selected }}
                >
                  {color ? <ListColorDot color={color} ring={selected ? colors.textOnAccent : colors.textSecondary} /> : null}
                  <Text style={[styles.chipText, { color: selected ? colors.textOnAccent : colors.textPrimary }]}>{list.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <ToggleRow
            label="Also buy for meals already planned"
            hint="Adds ingredients for meals already in this week, not only the new ones."
            value={options.includeExisting}
            onValueChange={(includeExisting) => onChange({ includeExisting })}
          />

          <Text style={styles.heading}>Shopping summary</Text>
          {preview.error ? (
            <Text style={[styles.line, { color: colors.dangerText }]} accessibilityRole="alert">
              {preview.error}
            </Text>
          ) : null}
          {!preview.error && preview.additions.length === 0 && !busy ? (
            <Text style={styles.line}>Nothing to add. Everything is on hand or already on the list.</Text>
          ) : null}
          <Section title={`To add (${preview.additions.length})`} lines={preview.additions} styles={styles} />
          <Section title="Already on your list" lines={preview.shortfalls} styles={styles} />
          <Section title="Not read as ingredients" lines={preview.unparseable} styles={styles} />
          <Section title="Headings left out" lines={preview.headings} styles={styles} />
          {preview.stapleCount > 0 ? (
            <Text style={styles.hint}>
              {preview.stapleCount} {preview.stapleCount === 1 ? 'ingredient is' : 'ingredients are'} covered by your staples.
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    panel: { gap: spacing.sm },
    heading: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginTop: spacing.sm },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      flexDirection: 'row',
      gap: 6,
      maxWidth: '100%',
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 14,
      borderRadius: MIN_TAP_TARGET / 2,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    chipText: { fontSize: 14, flexShrink: 1 },
    section: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: spacing.md,
      gap: 4,
    },
    sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
    line: { fontSize: 14, color: colors.textSecondary },
    hint: { fontSize: 12, color: colors.textSecondary },
  });
