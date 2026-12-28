import { usePresented } from '../../hooks/usePresented';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, TouchableOpacity, ScrollView, Modal, ActivityIndicator, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useListsQuery } from '../../hooks/queries/useListsQuery';
import { useCreateList } from '../../hooks/mutations/useListMutations';
import { useAddWeekToList } from '../../hooks/mutations/useWeekToList';
import { createSubmitGuard } from '../../lib/submit-guard';
import { GROCERIES_LIST_NAME, shoppingListsOnly } from '../../lib/list-types';
import { resolveTargetListId } from '../../lib/meal-plan/review';
import { listColorName, listColorOf } from '../../lib/list-colors';
import { ListColorDot } from './ListColorDot';
import { resolveMealPlanSettings } from '../../lib/meal-plan/settings';
import { weekSummary, type WeekAdded, type WeekRow } from '../../lib/meal-plan/week-groceries';

/** What every preview has, whatever it was built from (a week, a recipe). */
export type ListPreview =
  | { ok: true; rows: WeekRow[]; pantrySkipped: number; chosenSkipped?: number; stapleSkipped: number; onListSkipped: number }
  | { ok: false; error: { message: string } };
type Ready<T extends ListPreview> = Extract<T, { ok: true }>;

interface Props<T extends ListPreview> {
  visible: boolean;
  onClose: () => void;
  /** The sheet title: "Add missing to list". */
  title: string;
  /** What is being read, for the loading text: "the recipe". */
  subject: string;
  /** Everything the preview depends on except the list (the sheet adds the list). */
  queryKey: readonly unknown[];
  /** Build the preview for a list. Writes nothing. */
  load: (listId: string) => Promise<T>;
  /** Shown when there are no rows to add: why, or null for nothing. */
  emptyMessage: (data: Ready<T>) => string | null;
  /** An extra small note under the rows, or null. */
  footnote?: (data: Ready<T>) => string | null;
  /** Called after the write commits: the toast text and what was written, for Undo. */
  onAdded: (summary: string, done: WeekAdded) => void;
}

/**
 * The sheet that adds previewed rows to a shopping list, shared by the week
 * (issue #172) and a single recipe (issue #70). Pick the list, see every line
 * the source still needs (the pantry and staples already taken out, a line the
 * list has merged instead of duplicated), tick or untick, then confirm. Nothing
 * is written until the confirm button; Cancel writes nothing. The confirm is
 * one transaction, and the parent shows a toast with Undo (useAddedToast).
 */
export function AddToListSheet<T extends ListPreview>({ visible, onClose, title, subject, queryKey, load, emptyMessage, footnote, onAdded }: Props<T>) {
  const modalVisible = usePresented(visible);
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { household } = useHousehold();
  const listsQuery = useListsQuery();
  const createList = useCreateList();
  const add = useAddWeekToList();
  const guard = useRef(createSubmitGuard()).current;

  const lists = useMemo(() => shoppingListsOnly(listsQuery.data ?? []), [listsQuery.data]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const defaultId = useMemo(
    () => resolveTargetListId(resolveMealPlanSettings(household?.settings).listId, lists),
    [household?.settings, lists]
  );
  // A picked list that was since deleted or retyped falls back to the default.
  const listId = pickedId && lists.some((l) => l.id === pickedId) ? pickedId : defaultId;

  const preview = useQuery({
    queryKey: [...queryKey, household?.id, listId],
    enabled: visible && !!household?.id && !!listId,
    gcTime: 0,
    staleTime: 0,
    queryFn: () => load(listId!),
  });
  const data = preview.data && preview.data.ok ? (preview.data as Ready<T>) : null;

  // Unticked rows. Default: everything ticked. Resets when the rows change.
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const rowsKey = data ? data.rows.map((r) => r.id).join('\n') : '';
  useEffect(() => setOff(new Set()), [rowsKey, listId]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setPickedId(null);
      setError(null);
    }
  }, [visible]);

  const close = useCallback(() => {
    if (guard.busy) return;
    onClose();
  }, [guard, onClose]);

  const rows = data?.rows ?? [];
  const chosen = rows.filter((r) => !off.has(r.id));
  const toggle = useCallback(
    (id: string) =>
      setOff((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    []
  );

  const confirm = () =>
    guard.run(async () => {
      if (!listId || !data || chosen.length === 0) return;
      setError(null);
      try {
        const res = await add.mutateAsync({ listId, rows: chosen });
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        const listName = lists.find((l) => l.id === listId)?.name;
        onAdded(`${weekSummary(res.result, data)}${listName ? ` Open ${listName} to see them.` : ''}`, res.result);
        onClose();
      } catch {
        setError('Could not add the items. Nothing was changed. Please try again.');
      }
    });

  const makeGroceries = async () => {
    setError(null);
    try {
      const created = await createList.mutateAsync({ name: GROCERIES_LIST_NAME, list_type: 'shopping' });
      setPickedId(created.id);
    } catch {
      setError('Could not create the Groceries list. Please try again.');
    }
  };

  const loading = listsQuery.isLoading || (!!listId && preview.isLoading);
  const failed = preview.data && !preview.data.ok ? preview.data.error.message : preview.isError ? `Could not read ${subject}. Please try again.` : null;
  const emptyText = data && rows.length === 0 ? emptyMessage(data) : null;
  const note = data && footnote ? footnote(data) : null;
  const canConfirm = !!data && chosen.length > 0 && !add.isPending;
  const skippedNote = data
    ? [
        data.pantrySkipped > 0 ? `${data.pantrySkipped} in the pantry` : null,
        data.chosenSkipped ? `${data.chosenSkipped} on hand` : null,
        data.stapleSkipped > 0 ? `${data.stapleSkipped} covered by staples` : null,
        data.onListSkipped > 0 ? `${data.onListSkipped} already on the list` : null,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.header}>
          <TouchableOpacity
            style={[styles.headerButton, add.isPending && styles.dim]}
            onPress={close}
            disabled={add.isPending}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            accessibilityState={{ disabled: add.isPending }}
          >
            <Text style={styles.headerButtonText}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <View style={styles.headerButton} />
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {!listsQuery.isLoading && lists.length === 0 ? (
            <View style={styles.block}>
              <Text style={styles.muted}>There is no shopping list yet.</Text>
              <TouchableOpacity
                style={[styles.button, { backgroundColor: accent }, createList.isPending && styles.dim]}
                onPress={makeGroceries}
                disabled={createList.isPending}
                accessibilityRole="button"
                accessibilityLabel={`Create a ${GROCERIES_LIST_NAME} list`}
                accessibilityState={{ disabled: createList.isPending }}
              >
                <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>Create {GROCERIES_LIST_NAME}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {lists.length > 0 ? (
            <View style={styles.block}>
              <Text style={styles.heading} accessibilityRole="header">
                Shopping list
              </Text>
              <View style={styles.chips}>
                {lists.map((list) => {
                  const selected = list.id === listId;
                  const color = listColorOf(list);
                  return (
                    <TouchableOpacity
                      key={list.id}
                      style={[
                        styles.chip,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                        selected && { backgroundColor: accent, borderColor: accent },
                      ]}
                      onPress={() => setPickedId(list.id)}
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
            </View>
          ) : null}

          {loading ? (
            <View style={styles.row} accessibilityLiveRegion="polite" accessibilityLabel={`Reading ${subject}`}>
              <ActivityIndicator color={accent} />
              <Text style={styles.muted}>{`Reading ${subject}...`}</Text>
            </View>
          ) : null}

          {failed ? (
            <Text style={[styles.notice, { color: colors.dangerText }]} accessibilityRole="alert">
              {failed}
            </Text>
          ) : null}

          {emptyText ? <Text style={styles.muted}>{emptyText}</Text> : null}

          {rows.length > 0 ? (
            <View style={styles.block}>
              <View style={styles.listHeader}>
                <Text style={styles.heading} accessibilityRole="header">
                  {`${chosen.length} of ${rows.length} selected`}
                </Text>
                <TouchableOpacity
                  style={styles.linkButton}
                  onPress={() => setOff(chosen.length === rows.length ? new Set(rows.map((r) => r.id)) : new Set())}
                  accessibilityRole="button"
                  accessibilityLabel={chosen.length === rows.length ? 'Select none' : 'Select all'}
                >
                  <Text style={[styles.linkText, { color: accent }]}>{chosen.length === rows.length ? 'Select none' : 'Select all'}</Text>
                </TouchableOpacity>
              </View>
              {rows.map((row) => (
                <PreviewRow key={row.id} row={row} checked={!off.has(row.id)} onToggle={toggle} colors={colors} accent={accent} styles={styles} />
              ))}
            </View>
          ) : null}

          {data && skippedNote ? <Text style={styles.hint}>Left out: {skippedNote}.</Text> : null}
          {note ? <Text style={styles.hint}>{note}</Text> : null}
        </ScrollView>

        <View style={styles.bar}>
          {error ? (
            <Text style={[styles.notice, { color: colors.dangerText }]} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <TouchableOpacity
            style={[styles.confirm, { backgroundColor: accent }, !canConfirm && styles.dim]}
            onPress={confirm}
            disabled={!canConfirm}
            accessibilityRole="button"
            accessibilityLabel={`Add ${chosen.length} ${chosen.length === 1 ? 'item' : 'items'} to the list`}
            accessibilityState={{ disabled: !canConfirm, busy: add.isPending }}
          >
            {add.isPending ? (
              <ActivityIndicator color={colors.textOnAccent} />
            ) : (
              <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>
                Add {chosen.length} {chosen.length === 1 ? 'item' : 'items'}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

interface RowProps {
  row: WeekRow;
  checked: boolean;
  onToggle: (id: string) => void;
  colors: Palette;
  accent: string;
  styles: ReturnType<typeof makeStyles>;
}

const PreviewRow = React.memo(function PreviewRow({ row, checked, onToggle, colors, accent, styles }: RowProps) {
  const update = row.kind === 'update';
  const label = update ? `Change ${row.before} to ${row.text}` : `Add ${row.text}`;
  return (
    <TouchableOpacity
      style={styles.item}
      onPress={() => onToggle(row.id)}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={26} color={checked ? accent : colors.textSecondary} />
      <View style={styles.itemText}>
        <Text style={styles.itemTitle}>{row.text}</Text>
        {update ? <Text style={styles.muted}>{`Now on the list: ${row.before}`}</Text> : null}
      </View>
    </TouchableOpacity>
  );
});

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerButton: { minWidth: 72, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerButtonText: { fontSize: 16, color: colors.textSecondary },
    title: { flexShrink: 1, fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    content: { padding: spacing.lg, gap: spacing.lg },
    block: { gap: spacing.sm },
    heading: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
    listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    linkButton: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'flex-end' },
    linkText: { fontSize: 15, fontWeight: '600' },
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
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    item: {
      minHeight: MIN_TAP_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
    },
    itemText: { flex: 1, gap: 2 },
    itemTitle: { fontSize: 16, color: colors.textPrimary },
    muted: { fontSize: 14, color: colors.textSecondary },
    hint: { fontSize: 12, color: colors.textSecondary },
    notice: { fontSize: 14 },
    bar: {
      padding: spacing.lg,
      gap: spacing.sm,
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    confirm: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    button: { minHeight: MIN_TAP_TARGET, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
    buttonText: { fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
  });
