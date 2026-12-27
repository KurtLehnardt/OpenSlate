import React, { useMemo } from 'react';
import { View, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import type { ResultLines } from '../../lib/meal-plan/review';

interface Props {
  result: ResultLines;
  onDone: () => void;
}

function Block({ title, lines, styles }: { title: string; lines: readonly string[]; styles: ReturnType<typeof makeStyles> }) {
  if (lines.length === 0) return null;
  return (
    <View style={styles.block}>
      <Text style={styles.blockTitle}>{title}</Text>
      {lines.map((line) => (
        <Text key={line} style={styles.line}>
          {line}
        </Text>
      ))}
    </View>
  );
}

/** What applying the plan did. The sheet closes when the user taps Done. */
export function PlanResultView({ result, onDone }: Props) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.headline} accessibilityRole="header" accessibilityLiveRegion="polite">
          {result.headline}
        </Text>
        {result.events ? <Text style={styles.line}>{result.events}</Text> : null}
        {result.groceries ? <Text style={styles.line}>{result.groceries}</Text> : null}
        <Block title="Replaced" lines={result.replaced} styles={styles} />
        <Block title="Skipped" lines={result.skipped} styles={styles} />
        <Block title="Check your list" lines={result.notes} styles={styles} />
      </ScrollView>
      <TouchableOpacity
        style={[styles.done, { backgroundColor: accent }]}
        onPress={onDone}
        accessibilityRole="button"
        accessibilityLabel="Done"
      >
        <Text style={[styles.doneText, { color: colors.textOnAccent }]}>Done</Text>
      </TouchableOpacity>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: spacing.lg, gap: spacing.md },
    headline: { fontSize: 22, fontWeight: '700', color: colors.textPrimary },
    line: { fontSize: 15, color: colors.textSecondary },
    block: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: spacing.md,
      gap: 4,
    },
    blockTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
    done: {
      minHeight: 48,
      margin: spacing.lg,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    doneText: { fontSize: 16, fontWeight: '600', minHeight: MIN_TAP_TARGET - 24 },
  });
