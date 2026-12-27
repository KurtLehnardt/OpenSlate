import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from './Text';
import { useAppTheme, MIN_TAP_TARGET } from '../../theme';
import { dateChipKeys, formatChipDate } from '../../lib/date-chips';

interface DateChipStripProps {
  /** The 'YYYY-MM-DD' the strip is built around (a household's today, or the form's start date). */
  anchor: string;
  /** Days offered before the anchor (default 0). */
  daysBefore?: number;
  /** How many consecutive days to offer (default 60). */
  count?: number;
  /** The selected 'YYYY-MM-DD', or '' for none. */
  value: string;
  onChange: (key: string) => void;
}

/**
 * A horizontal strip of day chips (default 60 days), shared by the event form
 * and the pantry expiry. The caller decides the anchor, so a household screen
 * passes householdTodayKey and is not shifted by the device's own zone.
 */
export function DateChipStrip({ anchor, daysBefore = 0, count = 60, value, onChange }: DateChipStripProps) {
  const { accent, colors } = useAppTheme();
  const keys = useMemo(() => dateChipKeys(anchor, daysBefore, count), [anchor, daysBefore, count]);
  return (
    <ScrollView horizontal style={styles.scroll} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      {keys.map((key) => {
        const selected = key === value;
        const label = formatChipDate(key);
        return (
          <TouchableOpacity
            key={key}
            style={[styles.chip, { backgroundColor: selected ? accent : colors.surfaceSecondary }]}
            onPress={() => onChange(key)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
          >
            <Text
              style={[
                styles.text,
                { color: selected ? colors.textOnAccent : colors.textSecondary },
                selected && styles.textActive,
              ]}
            >
              {label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { marginTop: 8, maxHeight: 44 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginRight: 6,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  text: { fontSize: 13 },
  textActive: { fontWeight: '600' },
});
