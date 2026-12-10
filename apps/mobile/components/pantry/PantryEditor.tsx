import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Switch, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { ChipSelect } from '../ui/ChipSelect';
import { ExpiryField } from './ExpiryField';
import { mergeOptions } from '../../lib/chips';
import type { PantryItemRecord } from '../../lib/db/rows';
import { COMMON_CATEGORIES, draftFromItem, planEdit, type EditPlan } from '../../lib/pantry-view';

interface PantryEditorProps {
  item: PantryItemRecord;
  /** The whole pantry (for the rename-collision notice) and the categories in use. */
  items: readonly PantryItemRecord[];
  usedCategories: readonly string[];
  today: string;
  /** Show a Back button (compact layout, where the editor replaces the list). */
  onBack?: () => void;
  /** Saves the validated plan; rejects with the failure. */
  onSave: (item: PantryItemRecord, plan: Extract<EditPlan, { ok: true }>) => Promise<void>;
  onDelete: (item: PantryItemRecord) => void;
}

/**
 * Edit one item: name (a rename onto another item merges them), the exact
 * amount and unit, category, expiry, and the staple switch. Blank fields
 * clear. The parent remounts it (key) after a save so it shows what was stored.
 */
export function PantryEditor({ item, items, usedCategories, today, onBack, onSave, onDelete }: PantryEditorProps) {
  const { accent, colors, isDark } = useAppTheme();
  const [draft, setDraft] = useState(() => draftFromItem(item));
  const [draftCategory, setDraftCategory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    if (error) setError(null);
  };
  const options = useMemo(
    () => mergeOptions(COMMON_CATEGORIES, usedCategories, draft.category ? [draft.category] : []),
    [usedCategories, draft.category]
  );
  const preview = planEdit(item, draft, items);
  const mergeNotice = preview.ok && preview.mergesWith ? preview.mergesWith.name : null;

  const save = async () => {
    if (busy) return;
    const plan = planEdit(item, { ...draft, category: draft.category || draftCategory }, items);
    if (!plan.ok) {
      setError(plan.error);
      return;
    }
    setBusy(true);
    try {
      await onSave(item, plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Please try again.');
      setBusy(false);
    }
  };

  const input = [styles.input, { backgroundColor: colors.surface, borderColor: colors.borderInput, color: colors.textPrimary }];
  const label = [styles.label, { color: colors.textSecondary }];

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.header}>
        {onBack ? (
          <TouchableOpacity
            style={styles.back}
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Back to the pantry list"
          >
            <Ionicons name="chevron-back" size={22} color={accent} />
            <Text style={[styles.backText, { color: accent }]}>Pantry</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={[styles.title, { color: colors.textPrimary }]} accessibilityRole="header" numberOfLines={1}>
          Edit item
        </Text>
      </View>

      <Text style={label}>Name</Text>
      <TextInput
        style={input}
        value={draft.name}
        onChangeText={(t) => set('name', t)}
        placeholder="Name"
        placeholderTextColor={colors.textTertiary}
        keyboardAppearance={isDark ? 'dark' : 'light'}
        autoCorrect={false}
        accessibilityLabel="Item name"
      />
      {mergeNotice ? (
        <Text style={[styles.notice, { color: colors.textSecondary }]}>
          {`"${mergeNotice}" is already in the pantry. Saving merges the two items.`}
        </Text>
      ) : null}

      <View style={styles.pair}>
        <View style={styles.pairAmount}>
          <Text style={label}>Amount</Text>
          <TextInput
            style={input}
            value={draft.quantity}
            onChangeText={(t) => set('quantity', t)}
            placeholder="e.g. 2 or 1/2"
            placeholderTextColor={colors.textTertiary}
            keyboardAppearance={isDark ? 'dark' : 'light'}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
            accessibilityLabel="Amount"
          />
        </View>
        <View style={styles.pairUnit}>
          <Text style={label}>Unit</Text>
          <TextInput
            style={input}
            value={draft.unit}
            onChangeText={(t) => set('unit', t)}
            placeholder="lb, cup, can"
            placeholderTextColor={colors.textTertiary}
            keyboardAppearance={isDark ? 'dark' : 'light'}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Unit"
          />
        </View>
      </View>

      <ExpiryField value={draft.expires_on} onChange={(v) => set('expires_on', v)} today={today} />

      <Text style={label}>Category</Text>
      <ChipSelect
        options={options}
        selected={draft.category ? [draft.category] : []}
        multi={false}
        onChange={(next) => set('category', next[0] ?? '')}
        onDraftChange={setDraftCategory}
        addLabel="Add category"
        groupLabel="Category"
      />

      <View style={styles.stapleRow}>
        <View style={styles.stapleText}>
          <Text style={[styles.stapleTitle, { color: colors.textPrimary }]}>Staple</Text>
          <Text style={[styles.notice, { color: colors.textSecondary }]}>
            Always on hand: meal plans never add it to the grocery list and it never counts as expired.
          </Text>
        </View>
        <Switch
          value={draft.is_staple}
          onValueChange={(v) => set('is_staple', v)}
          trackColor={{ true: accent, false: colors.border }}
          accessibilityLabel="Staple"
        />
      </View>

      {error ? (
        <Text style={[styles.error, { color: colors.dangerText }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <TouchableOpacity
        style={[styles.save, { backgroundColor: accent }, busy && styles.disabled]}
        onPress={save}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Save item"
        accessibilityState={{ disabled: busy }}
      >
        <Text style={[styles.saveText, { color: colors.textOnAccent }]}>Save</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.delete}
        onPress={() => onDelete(item)}
        accessibilityRole="button"
        accessibilityLabel={`Delete ${item.name}`}
      >
        <Text style={[styles.deleteText, { color: colors.dangerText }]}>Delete item</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TAP_TARGET },
  backText: { fontSize: 16 },
  title: { fontSize: 20, fontWeight: '700', flexShrink: 1 },
  label: { fontSize: 13, fontWeight: '600', marginTop: spacing.sm },
  input: {
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  notice: { fontSize: 13 },
  pair: { flexDirection: 'row', gap: spacing.sm },
  pairAmount: { flex: 1 },
  pairUnit: { flex: 1 },
  stapleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  stapleText: { flex: 1 },
  stapleTitle: { fontSize: 16, fontWeight: '600' },
  error: { fontSize: 14 },
  save: {
    minHeight: MIN_TAP_TARGET + 4,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.md,
  },
  saveText: { fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  delete: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'center' },
  deleteText: { fontSize: 16, fontWeight: '600' },
});
