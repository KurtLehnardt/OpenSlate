import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Alert, ActivityIndicator, StyleSheet } from 'react-native';
import { Text } from '../../components/ui/Text';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useAppTheme, spacing } from '../../theme';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { PantryEditor } from '../../components/pantry/PantryEditor';
import { usePantryQuery } from '../../hooks/queries/usePantryQuery';
import { usePantryActions } from '../../hooks/mutations/usePantryMutations';
import { useHouseholdToday } from '../../hooks/useHouseholdToday';
import {
  deleteConfirmation,
  editConfirmation,
  shouldConfirmLeave,
  usedCategories as usedCategoriesOf,
  type EditPlan,
} from '../../lib/pantry-view';
import type { PantryItemRecord } from '../../lib/db/rows';

/**
 * The editor as its own screen: used below 900 pt, where the list and the
 * editor cannot sit side by side (TwoPane's docs prefer a pushed route to
 * showDetail in compact mode). A real route means the header back button, the
 * iOS swipe-back and the Android back button all behave, and leaving with
 * unsaved edits asks first. Saving or deleting returns to the list with the
 * confirmation as its toast (via the `notice` param).
 */
export default function PantryItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const { accent, colors } = useAppTheme();
  const contentStyle = useContentStyle('form');
  const { data, isLoading } = usePantryQuery();
  const items = useMemo(() => data ?? [], [data]);
  const item = items.find((i) => i.id === id) ?? null;
  const actions = usePantryActions();
  const today = useHouseholdToday();
  const usedCategories = useMemo(() => usedCategoriesOf(items), [items]);

  // The ref is what the listener reads; the state turns the iOS swipe-back off while there are
  // unsaved edits (a beforeRemove listener cannot stop that gesture, the same as app/recipe/new.tsx).
  const dirty = useRef(false);
  const [hasEdits, setHasEdits] = useState(false);
  // Set before a deliberate exit (save, delete), so the unsaved-edits prompt stays out of the way.
  const leaving = useRef(false);
  const setDirty = useCallback((next: boolean) => {
    dirty.current = next;
    setHasEdits(next);
  }, []);

  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!shouldConfirmLeave({ dirty: dirty.current, leaving: leaving.current })) return;
        e.preventDefault();
        Alert.alert('Discard changes?', 'This item has edits that are not saved.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation]
  );

  const finish = useCallback(
    (notice: string) => {
      leaving.current = true;
      router.dismissTo({ pathname: '/pantry', params: { notice } });
    },
    [router]
  );

  const handleSave = useCallback(
    async (target: PantryItemRecord, plan: Extract<EditPlan, { ok: true }>) => {
      const saved = await actions.update(target.id, plan.patch);
      if (!saved) throw new Error('That item no longer exists.');
      finish(editConfirmation(plan, saved));
    },
    [actions, finish]
  );

  const handleDelete = useCallback(
    (target: PantryItemRecord) => {
      const { title, message } = deleteConfirmation(target);
      Alert.alert(title, message, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await actions.remove(target.id);
              finish(`Deleted ${target.name}`);
            } catch (err) {
              Alert.alert('Could not delete the item', err instanceof Error ? err.message : 'Please try again.');
            }
          },
        },
      ]);
    },
    [actions, finish]
  );

  if (isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }
  if (!item) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.text, { color: colors.textSecondary }]}>This item is no longer in the pantry.</Text>
      </View>
    );
  }
  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ gestureEnabled: !hasEdits }} />
      <View style={[styles.flex, contentStyle]}>
        <PantryEditor
          key={item.id}
          item={item}
          items={items}
          usedCategories={usedCategories}
          today={today}
          onDirtyChange={setDirty}
          onSave={handleSave}
          onDelete={handleDelete}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  text: { fontSize: 15, textAlign: 'center' },
});
