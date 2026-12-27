import React, { useMemo, useState } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text, TextInput } from '../ui/Text';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { ChipSelect } from '../ui/ChipSelect';
import { ExpiryField } from './ExpiryField';
import { mergeOptions } from '../../lib/chips';
import { createSubmitGuard } from '../../lib/submit-guard';
import { COMMON_CATEGORIES, planAddLine } from '../../lib/pantry-view';

interface AddItemFormProps {
  today: string;
  /** Categories already in use, offered next to the common ones. */
  usedCategories: readonly string[];
  /** Runs the add; resolves the confirmation text, or rejects with the failure. */
  onAdd: (plan: Extract<ReturnType<typeof planAddLine>, { ok: true }>) => Promise<string>;
  /** Shows the confirmation (the screen owns the banner). */
  onConfirmed: (message: string) => void;
}

/**
 * One free-text line ("2 lb chicken thighs") plus an optional expiry and an
 * optional category. The line is parsed by planAddLine and added in mode 'add'.
 */
export function AddItemForm({ today, usedCategories, onAdd, onConfirmed }: AddItemFormProps) {
  const { accent, colors, isDark } = useAppTheme();
  const [line, setLine] = useState('');
  const [expires, setExpires] = useState('');
  const [category, setCategory] = useState<string[]>([]);
  const [draftCategory, setDraftCategory] = useState('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One add at a time, taken before the first await: a double Return would otherwise add twice.
  const [guard] = useState(createSubmitGuard);
  const options = useMemo(() => mergeOptions(COMMON_CATEGORIES, usedCategories, category), [usedCategories, category]);

  const submit = () =>
    guard.run(async () => {
      const plan = planAddLine(line, { expires_on: expires, category: category[0] ?? draftCategory, today });
      if (!plan.ok) {
        setError(plan.error);
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const message = await onAdd(plan);
        setLine('');
        setExpires('');
        setCategory([]);
        setDraftCategory('');
        setOpen(false);
        onConfirmed(message);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not add the item. Please try again.');
      } finally {
        setBusy(false);
      }
    });

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.row}>
        <TextInput
          style={[styles.input, { backgroundColor: colors.background, borderColor: colors.borderInput, color: colors.textPrimary }]}
          value={line}
          onChangeText={(t) => {
            setLine(t);
            if (error) setError(null);
          }}
          onSubmitEditing={submit}
          placeholder="Add an item, e.g. 2 lb chicken thighs"
          placeholderTextColor={colors.placeholder}
          keyboardAppearance={isDark ? 'dark' : 'light'}
          returnKeyType="done"
          autoCorrect={false}
          accessibilityLabel="Add pantry item"
        />
        <TouchableOpacity
          style={[styles.addButton, { backgroundColor: accent }, (busy || line.trim() === '') && styles.disabled]}
          onPress={submit}
          disabled={busy || line.trim() === ''}
          accessibilityRole="button"
          accessibilityLabel="Add to pantry"
          accessibilityState={{ disabled: busy || line.trim() === '' }}
        >
          <Text style={[styles.addText, { color: colors.textOnAccent }]}>Add</Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity
        style={styles.optionsToggle}
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityLabel={open ? 'Hide expiry and category' : 'Show expiry and category'}
        accessibilityState={{ expanded: open }}
      >
        <Text style={[styles.optionsText, { color: colors.textPrimary }]}>{open ? 'Hide expiry and category' : 'Expiry and category'}</Text>
      </TouchableOpacity>
      {open ? (
        <View style={styles.options}>
          <ExpiryField value={expires} onChange={setExpires} today={today} />
          <Text style={[styles.label, { color: colors.textSecondary }]}>Category (optional)</Text>
          <ChipSelect
            options={options}
            selected={category}
            multi={false}
            onChange={setCategory}
            onDraftChange={setDraftCategory}
            addLabel="Add category"
            groupLabel="Category"
          />
        </View>
      ) : null}
      {error ? (
        <Text style={[styles.error, { color: colors.dangerText }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: spacing.md, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: {
    flex: 1,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  addButton: {
    minHeight: MIN_TAP_TARGET,
    minWidth: 64,
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addText: { fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  optionsToggle: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
  optionsText: { fontSize: 14, fontWeight: '600', textDecorationLine: 'underline' },
  options: { gap: spacing.md },
  label: { fontSize: 13, fontWeight: '600', marginBottom: -spacing.xs },
  error: { fontSize: 13 },
});
