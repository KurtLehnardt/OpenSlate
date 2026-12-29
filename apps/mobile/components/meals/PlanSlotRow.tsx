import React, { useMemo } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useHousehold } from '../../contexts/HouseholdContext';
import { categoriesOf, categoryColor } from '../../lib/meal-plan/categories';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { ACTION_LABELS, actionA11yLabel, rowA11ySummary, type PlanRow, type RowAction, type SlotKey } from '../../lib/meal-plan/review';

interface PlanSlotRowProps {
  row: PlanRow;
  /** True while a plan is being computed: the buttons wait. */
  busy: boolean;
  onAction: (key: SlotKey, action: RowAction) => void;
}

function PlanSlotRowComponent({ row, busy, onAction }: PlanSlotRowProps) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { household } = useHousehold();
  const category = useMemo(() => categoriesOf(household?.settings).find((c) => c.key === row.slot), [household?.settings, row.slot]);
  const muted = row.status === 'empty' || row.status === 'skipped' || row.status === 'past';
  const past = row.status === 'past';

  return (
    <View
      style={[styles.row, row.locked && { borderColor: accent }, past && styles.past]}
      accessible={false}
      testID={`plan-row-${row.key}`}
    >
      <View style={styles.main} accessible accessibilityLabel={rowA11ySummary(row)}>
        <View style={styles.titleLine}>
          {category ? <View style={[styles.dot, { backgroundColor: categoryColor(colors, category) }]} importantForAccessibility="no" accessibilityElementsHidden /> : null}
          <Text style={styles.slotText}>{row.slotText}</Text>
          {row.locked ? <Ionicons name="lock-closed" size={14} color={accent} /> : null}
        </View>
        <Text style={[styles.title, muted && styles.titleMuted]} numberOfLines={2}>
          {row.title ?? (row.status === 'skipped' ? 'Left empty' : 'Nothing planned')}
        </Text>
        {past ? <Text style={styles.detail}>Past, not planned</Text> : null}
        {row.byAi ? (
          <View style={styles.titleLine}>
            <Ionicons name="sparkles-outline" size={14} color={colors.textSecondary} />
            <Text style={styles.byAi}>Changed by AI</Text>
          </View>
        ) : null}
        {row.replacesTitle ? (
          <Text style={styles.detail}>Replaces {row.replacesTitle}</Text>
        ) : null}
        {row.status === 'proposal' || row.status === 'replacing' || row.status === 'empty'
          ? row.reasons.map((reason) => (
              <Text key={reason} style={styles.reason}>
                {reason}
              </Text>
            ))
          : null}
      </View>
      <View style={styles.actions}>
        {row.actions.map((action) => {
          const off = busy || row.disabled.includes(action);
          // Lock is one toggle: the same button whether or not it is locked, so screen reader focus stays on it.
          const isToggle = action === 'lock';
          return (
            <TouchableOpacity
              key={action}
              style={[
                styles.button,
                { borderColor: colors.border },
                isToggle && row.locked && { borderColor: accent, backgroundColor: accent },
                off && styles.buttonBusy,
              ]}
              onPress={() => onAction(row.key, action)}
              disabled={off}
              accessibilityRole={isToggle ? 'togglebutton' : 'button'}
              accessibilityLabel={actionA11yLabel(row, action)}
              accessibilityState={isToggle ? { selected: row.locked, disabled: off } : { disabled: off }}
            >
              <Text
                style={[
                  styles.buttonText,
                  { color: isToggle && row.locked ? colors.textOnAccent : action === 'swap' || isToggle ? accent : colors.textSecondary },
                ]}
              >
                {ACTION_LABELS[action]}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

export const PlanSlotRow = React.memo(PlanSlotRowComponent);

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: spacing.md,
      gap: spacing.sm,
    },
    past: { opacity: 0.5 },
    main: { gap: 2 },
    dot: { width: 10, height: 10, borderRadius: 5 },
    titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    slotText: { fontSize: 12, fontWeight: '600', color: colors.textTertiary, textTransform: 'uppercase' },
    title: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    titleMuted: { color: colors.textSecondary, fontWeight: '400' },
    detail: { fontSize: 13, color: colors.textSecondary },
    reason: { fontSize: 13, color: colors.textSecondary },
    byAi: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    button: {
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 14,
      borderRadius: 10,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    buttonBusy: { opacity: 0.5 },
    buttonText: { fontSize: 14, fontWeight: '600' },
  });
