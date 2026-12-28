import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  TouchableOpacity,
  SectionList,
  StyleSheet,
  Alert,
  AccessibilityInfo,
  Platform,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Text, TextInput } from '../../components/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { TwoPane, useTwoPane } from '../../components/layout/TwoPane';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { AddItemForm } from '../../components/pantry/AddItemForm';
import { PantryRow } from '../../components/pantry/PantryRow';
import { PantryToast, type ToastMessage } from '../../components/pantry/PantryToast';
import { PantryEditor } from '../../components/pantry/PantryEditor';
import { usePantryQuery } from '../../hooks/queries/usePantryQuery';
import { usePantryActions } from '../../hooks/mutations/usePantryMutations';
import { useHouseholdToday } from '../../hooks/useHouseholdToday';
import { DETAIL_MIN_WIDTH } from '../../lib/layout';
import type { PantryItemRecord } from '../../lib/db/rows';
import {
  deleteConfirmation,
  editConfirmation,
  expiringItems,
  filterPantry,
  groupByCategory,
  plusOneQuantity,
    usedCategories as usedCategoriesOf,
  usedUpMessage,
  type AddLinePlan,
  type EditPlan,
} from '../../lib/pantry-view';

/** The split layout starts at the expanded breakpoint (900): master + DETAIL_MIN_WIDTH. */
const MASTER_WIDTH = 900 - DETAIL_MIN_WIDTH;
const EXPIRING_TITLE = 'Expiring soon';

/** How long a toast (and its Undo) stays up. */
const TOAST_MS = 8000;

/** One list row. An item can show in Expiring soon and in its category, so the key names the section too. */
interface PantryListRow {
  key: string;
  item: PantryItemRecord;
}

interface Section {
  /** SectionList's own key for the section header and footer. */
  key: string;
  title: string;
  kind: 'expiring' | 'group';
  data: PantryListRow[];
}

/**
 * Pantry (opened from the Meals tab). Add with one free-text line, search,
 * an Expiring soon section (expired items first, highlighted), items grouped by
 * category, quick +1 / Used up, swipe to delete, and an editor: a right pane
 * at 900pt and wider, a pushed route (app/pantry/[id].tsx) below that.
 * No PIN gate: the pantry is not an admin area.
 */
export default function PantryScreen() {
  const { household, isLoading: householdLoading } = useHousehold();
  const { accent, colors } = useAppTheme();
  const query = usePantryQuery();
  const items = useMemo(() => query.data ?? [], [query.data]);
  const actions = usePantryActions();
  const today = useHouseholdToday();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Split layout only: the item shown in the right pane, and whether its form has unsaved edits.
  // Below 900 pt an item opens as its own route (app/pantry/[id].tsx).
  const dirtyRef = useRef(false);
  const [saveNonce, setSaveNonce] = useState(0);
  const router = useRouter();
  // The screen's own setParams: router.setParams fails for a link that starts the app, before the navigation is ready.
  const navigation = useNavigation();
  const { notice } = useLocalSearchParams<{ notice?: string }>();
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );
  const showToast = useCallback((next: ToastMessage) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    // Android: the toast's live region already speaks it; announcing too would read it twice.
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(next.text);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  // A save or delete on the editor route returns here with its confirmation.
  useEffect(() => {
    if (!notice) return;
    showToast({ text: String(notice) });
    navigation.setParams({ notice: undefined } as never);
  }, [notice, navigation, showToast]);

  const selected = useMemo(() => items.find((i) => i.id === selectedId) ?? null, [items, selectedId]);
  const usedCategories = useMemo(() => usedCategoriesOf(items), [items]);

  const fail = useCallback((title: string, err: unknown) => {
    Alert.alert(title, err instanceof Error ? err.message : 'Please try again.');
  }, []);

  const handleAdd = useCallback(
    async (plan: Extract<AddLinePlan, { ok: true }>) => (await actions.addLine(plan)).message,
    [actions]
  );

  const handlePlusOne = useCallback(
    async (item: PantryItemRecord) => {
      if (plusOneQuantity(item) === null) return;
      try {
        await actions.plusOne(item.name);
      } catch (err) {
        fail('Could not update the item', err);
      }
    },
    [actions, fail]
  );

  const handleUsedUp = useCallback(
    async (item: PantryItemRecord) => {
      try {
        await actions.remove(item.id);
        if (selectedId === item.id) setSelectedId(null);
        let used = false;
        showToast({
          text: usedUpMessage(item),
          undo: () => {
            // One Undo per removal: a second tap must not merge the item in twice.
            if (used) return;
            used = true;
            setToast(null);
            actions
              .restore(item)
              .then((back) => showToast({ text: `Restored ${back.name}` }))
              .catch((err) => fail('Could not undo', err));
          },
        });
      } catch (err) {
        fail('Could not remove the item', err);
      }
    },
    [actions, fail, selectedId, showToast]
  );

  const handleDelete = useCallback(
    (item: PantryItemRecord) => {
      const { title, message } = deleteConfirmation(item);
      Alert.alert(title, message, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await actions.remove(item.id);
              if (selectedId === item.id) setSelectedId(null);
              showToast({ text: `Deleted ${item.name}` });
            } catch (err) {
              fail('Could not delete the item', err);
            }
          },
        },
      ]);
    },
    [actions, fail, selectedId, showToast]
  );

  const handleSave = useCallback(
    async (item: PantryItemRecord, plan: Extract<EditPlan, { ok: true }>) => {
      const saved = await actions.update(item.id, plan.patch);
      if (!saved) throw new Error('That item no longer exists.');
      setSelectedId(saved.id);
      // Remount the form on what was stored.
      setSaveNonce((n) => n + 1);
      showToast({ text: editConfirmation(plan, saved) });
    },
    [actions, showToast]
  );

  const handleDirtyChange = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);

  const handleOpen = useCallback(
    (item: PantryItemRecord, split: boolean) => {
      if (!split) {
        router.push({ pathname: '/pantry/[id]', params: { id: item.id } });
        return;
      }
      if (item.id === selectedId) return;
      const select = () => {
        dirtyRef.current = false;
        setSelectedId(item.id);
      };
      if (!dirtyRef.current) return select();
      Alert.alert('Discard changes?', 'The open item has edits that are not saved.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: select },
      ]);
    },
    [router, selectedId]
  );

  if (householdLoading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }
  if (!household) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No Household</Text>
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
          Join or create a household to keep a pantry.
        </Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.background }]} edges={['bottom']}>
      <TwoPane
        masterWidth={MASTER_WIDTH}
        master={
          <PantryMaster
            items={items}
            isLoading={query.isLoading}
            refreshing={query.isRefetching}
            onRefresh={query.refetch}
            today={today}
            usedCategories={usedCategories}
            selectedId={selectedId}
            onAdd={handleAdd}
            onConfirmed={(text) => showToast({ text })}
            onOpen={handleOpen}
            onPlusOne={handlePlusOne}
            onUsedUp={handleUsedUp}
            onDelete={handleDelete}
          />
        }
        detail={
          <PantryDetail
            item={selected}
            items={items}
            usedCategories={usedCategories}
            today={today}
            saveNonce={saveNonce}
            onDirtyChange={handleDirtyChange}
            onSave={handleSave}
            onDelete={handleDelete}
          />
        }
      />
      <PantryToast toast={toast} onDismiss={() => setToast(null)} />
    </SafeAreaView>
  );
}

interface MasterProps {
  items: PantryItemRecord[];
  isLoading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  today: string;
  usedCategories: string[];
  selectedId: string | null;
  onAdd: (plan: Extract<AddLinePlan, { ok: true }>) => Promise<string>;
  onConfirmed: (message: string) => void;
  onOpen: (item: PantryItemRecord, split: boolean) => void;
  onPlusOne: (item: PantryItemRecord) => void;
  onUsedUp: (item: PantryItemRecord) => void;
  onDelete: (item: PantryItemRecord) => void;
}

/** A separate component so useContentStyle and useTwoPane see the master pane's width. */
function PantryMaster(props: MasterProps) {
  const { items, today, selectedId } = props;
  const router = useRouter();
  const { accent, colors, isDark } = useAppTheme();
  const contentStyle = useContentStyle('list');
  const { isSplit } = useTwoPane();
  const [search, setSearch] = useState('');
  const [staplesOnly, setStaplesOnly] = useState(false);

  const filtered = useMemo(() => filterPantry(items, { search, staplesOnly }), [items, search, staplesOnly]);
  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    const soon = expiringItems(filtered, today);
    const rows = (kind: Section['kind'], list: PantryItemRecord[]): PantryListRow[] =>
      list.map((item) => ({ key: `${kind}:${item.id}`, item }));
    if (soon.length > 0) out.push({ key: `expiring:${EXPIRING_TITLE}`, title: EXPIRING_TITLE, kind: 'expiring', data: rows('expiring', soon) });
    for (const g of groupByCategory(filtered)) out.push({ key: `group:${g.title}`, title: g.title, kind: 'group', data: rows('group', g.items) });
    return out;
  }, [filtered, today]);
  const filtering = search.trim() !== '' || staplesOnly;
  const { onOpen } = props;
  const open = useCallback((i: PantryItemRecord) => onOpen(i, isSplit), [onOpen, isSplit]);

  const header = (
    <View style={styles.header}>
      <AddItemForm
        today={today}
        usedCategories={props.usedCategories}
        onAdd={props.onAdd}
        onConfirmed={props.onConfirmed}
      />
      <View style={styles.searchRow}>
        <TextInput
          style={[
            styles.search,
            { backgroundColor: colors.surface, borderColor: colors.borderInput, color: colors.textPrimary },
          ]}
          value={search}
          onChangeText={setSearch}
          placeholder="Search the pantry"
          placeholderTextColor={colors.placeholder}
          keyboardAppearance={isDark ? 'dark' : 'light'}
          returnKeyType="search"
          clearButtonMode="while-editing"
          autoCorrect={false}
          accessibilityLabel="Search the pantry"
        />
        <TouchableOpacity
          style={[
            styles.filterChip,
            { backgroundColor: colors.surface, borderColor: colors.border },
            staplesOnly && { backgroundColor: accent, borderColor: accent },
          ]}
          onPress={() => setStaplesOnly((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel="Show staples only"
          accessibilityState={{ selected: staplesOnly }}
        >
          <Text style={[styles.filterText, { color: staplesOnly ? colors.textOnAccent : colors.textPrimary }]}>
            Staples
          </Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity
        style={styles.ideasLink}
        onPress={() => router.push('/recipe/ideas')}
        accessibilityRole="button"
        accessibilityLabel="What can I make?"
      >
        <Text style={[styles.ideasText, { color: accent }]}>What can I make?</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SectionList
      sections={sections}
      keyExtractor={(row) => row.key}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => (
        <Text
          style={[
            styles.sectionTitle,
            { color: section.kind === 'expiring' ? colors.dangerText : colors.textSecondary },
          ]}
          accessibilityRole="header"
        >
          {section.title} ({section.data.length})
        </Text>
      )}
      renderItem={({ item: row }) => (
        <PantryRow
          item={row.item}
          today={today}
          selected={isSplit && row.item.id === selectedId}
          onOpen={open}
          onPlusOne={props.onPlusOne}
          onUsedUp={props.onUsedUp}
          onDelete={props.onDelete}
        />
      )}
      ListHeaderComponent={header}
      ListEmptyComponent={
        props.isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={accent} />
          </View>
        ) : (
          <View style={styles.center}>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              {filtering ? 'Nothing matches' : 'The pantry is empty. Add what you have above.'}
            </Text>
          </View>
        )
      }
      refreshControl={<RefreshControl refreshing={props.refreshing} onRefresh={props.onRefresh} />}
      contentContainerStyle={[contentStyle, styles.listContent]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    />
  );
}

interface DetailProps {
  item: PantryItemRecord | null;
  items: PantryItemRecord[];
  usedCategories: string[];
  today: string;
  saveNonce: number;
  onDirtyChange: (dirty: boolean) => void;
  onSave: (item: PantryItemRecord, plan: Extract<EditPlan, { ok: true }>) => Promise<void>;
  onDelete: (item: PantryItemRecord) => void;
}

function PantryDetail({ item, items, usedCategories, today, saveNonce, onDirtyChange, onSave, onDelete }: DetailProps) {
  const { colors } = useAppTheme();
  if (!item) {
    return (
      <View style={[styles.center, styles.flex, { backgroundColor: colors.background }]}>
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Select an item to edit it.</Text>
      </View>
    );
  }
  return (
    // key: a fresh form per item and per save, so a half-typed edit never leaks to the next item
    // and the form shows what was stored. Not per updated_at: a +1 or a sync on this item
    // must not throw away what is being typed.
    <PantryEditor
      key={`${item.id}:${saveNonce}`}
      item={item}
      items={items}
      usedCategories={usedCategories}
      today={today}
      onDirtyChange={onDirtyChange}
      onSave={onSave}
      onDelete={onDelete}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: spacing.xl, flex: 1 },
  emptyTitle: { fontSize: 18, fontWeight: '600', marginBottom: spacing.sm },
  emptyText: { fontSize: 15, textAlign: 'center' },
  header: { gap: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  search: {
    flex: 1,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  filterChip: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: MIN_TAP_TARGET / 2,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterText: { fontSize: 14, fontWeight: '600' },
  // Small and quiet: a line of text with a full-size target.
  ideasLink: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center' },
  ideasText: { fontSize: 15, fontWeight: '600' },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  // Room under the last row for the floating toast.
  listContent: { paddingBottom: 120 },
});
