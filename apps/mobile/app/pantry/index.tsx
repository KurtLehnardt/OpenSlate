import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  SectionList,
  StyleSheet,
  Alert,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { TwoPane, useTwoPane } from '../../components/layout/TwoPane';
import { useContentStyle } from '../../components/layout/ScreenContainer';
import { AddItemForm } from '../../components/pantry/AddItemForm';
import { PantryRow } from '../../components/pantry/PantryRow';
import { PantryEditor } from '../../components/pantry/PantryEditor';
import { usePantryQuery } from '../../hooks/queries/usePantryQuery';
import { usePantryActions } from '../../hooks/mutations/usePantryMutations';
import { householdTodayKey } from '../../lib/dates';
import { DETAIL_MIN_WIDTH } from '../../lib/layout';
import type { PantryItemRecord } from '../../lib/db/rows';
import {
  deleteConfirmation,
  editConfirmation,
  expiringItems,
  filterPantry,
  groupByCategory,
  plusOneQuantity,
  restoreInput,
  usedCategories as usedCategoriesOf,
  usedUpMessage,
  type AddLinePlan,
  type EditPlan,
} from '../../lib/pantry-view';

/** The split layout starts at the expanded breakpoint (900): master + DETAIL_MIN_WIDTH. */
const MASTER_WIDTH = 900 - DETAIL_MIN_WIDTH;
const EXPIRING_TITLE = 'Expiring soon';

interface Banner {
  text: string;
  undo?: () => void;
}

interface Section {
  title: string;
  /** The expiring section is keyed apart, since its items also appear in their category. */
  kind: 'expiring' | 'group';
  data: PantryItemRecord[];
}

/**
 * Pantry (opened from the Meals tab). Add with one free-text line, search,
 * an Expiring soon section (expired items first, highlighted), items grouped by
 * category, quick +1 / Used up, swipe to delete, and an editor: a right pane
 * at 900pt and wider, a full-screen pane replacing the list below that.
 * No PIN gate: the pantry is not an admin area.
 */
export default function PantryScreen() {
  const { household, isLoading: householdLoading, timezone } = useHousehold();
  const { accent, colors } = useAppTheme();
  const query = usePantryQuery();
  const items = useMemo(() => query.data ?? [], [query.data]);
  const actions = usePantryActions();
  const today = householdTodayKey(timezone);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compactOpen, setCompactOpen] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (bannerTimer.current) clearTimeout(bannerTimer.current);
    },
    []
  );
  const showBanner = useCallback((next: Banner) => {
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    setBanner(next);
    bannerTimer.current = setTimeout(() => setBanner(null), next.undo ? 8000 : 5000);
  }, []);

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
      const quantity = plusOneQuantity(item);
      if (quantity === null) return;
      try {
        await actions.update(item.id, { quantity });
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
        if (selectedId === item.id) {
          setSelectedId(null);
          setCompactOpen(false);
        }
        showBanner({
          text: usedUpMessage(item),
          undo: () => {
            actions
              .restore(restoreInput(item))
              .then(() => setBanner(null))
              .catch((err) => fail('Could not undo', err));
          },
        });
      } catch (err) {
        fail('Could not remove the item', err);
      }
    },
    [actions, fail, selectedId, showBanner]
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
              if (selectedId === item.id) {
                setSelectedId(null);
                setCompactOpen(false);
              }
              showBanner({ text: `Deleted ${item.name}` });
            } catch (err) {
              fail('Could not delete the item', err);
            }
          },
        },
      ]);
    },
    [actions, fail, selectedId, showBanner]
  );

  const handleSave = useCallback(
    async (item: PantryItemRecord, plan: Extract<EditPlan, { ok: true }>) => {
      const saved = await actions.update(item.id, plan.patch);
      if (!saved) throw new Error('That item no longer exists.');
      setSelectedId(saved.id);
      setCompactOpen(false);
      showBanner({ text: editConfirmation(plan, saved) });
    },
    [actions, showBanner]
  );

  const handleOpen = useCallback((item: PantryItemRecord, split: boolean) => {
    setSelectedId(item.id);
    if (!split) setCompactOpen(true);
  }, []);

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
        showDetail={compactOpen && selected !== null}
        master={
          <PantryMaster
            items={items}
            isLoading={query.isLoading}
            refreshing={query.isRefetching}
            onRefresh={query.refetch}
            today={today}
            usedCategories={usedCategories}
            selectedId={selectedId}
            banner={banner}
            onDismissBanner={() => setBanner(null)}
            onAdd={handleAdd}
            onConfirmed={(text) => showBanner({ text })}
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
            onBack={() => setCompactOpen(false)}
            onSave={handleSave}
            onDelete={handleDelete}
          />
        }
      />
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
  banner: Banner | null;
  onDismissBanner: () => void;
  onAdd: (plan: Extract<AddLinePlan, { ok: true }>) => Promise<string>;
  onConfirmed: (message: string) => void;
  onOpen: (item: PantryItemRecord, split: boolean) => void;
  onPlusOne: (item: PantryItemRecord) => void;
  onUsedUp: (item: PantryItemRecord) => void;
  onDelete: (item: PantryItemRecord) => void;
}

/** A separate component so useContentStyle and useTwoPane see the master pane's width. */
function PantryMaster(props: MasterProps) {
  const { items, today, selectedId, banner } = props;
  const { accent, colors, isDark } = useAppTheme();
  const contentStyle = useContentStyle('list');
  const { isSplit } = useTwoPane();
  const [search, setSearch] = useState('');
  const [staplesOnly, setStaplesOnly] = useState(false);

  const filtered = useMemo(() => filterPantry(items, { search, staplesOnly }), [items, search, staplesOnly]);
  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    const soon = expiringItems(filtered, today);
    if (soon.length > 0) out.push({ title: EXPIRING_TITLE, kind: 'expiring', data: soon });
    for (const g of groupByCategory(filtered)) out.push({ title: g.title, kind: 'group', data: g.items });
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
      {banner ? (
        <View
          style={[styles.banner, { backgroundColor: colors.successLight, borderColor: colors.border }]}
          accessibilityLiveRegion="polite"
        >
          <Text style={[styles.bannerText, { color: colors.successText }]}>{banner.text}</Text>
          {banner.undo ? (
            <TouchableOpacity
              style={styles.bannerAction}
              onPress={banner.undo}
              accessibilityRole="button"
              accessibilityLabel="Undo"
            >
              <Text style={[styles.bannerActionText, { color: accent }]}>Undo</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={styles.bannerAction}
            onPress={props.onDismissBanner}
            accessibilityRole="button"
            accessibilityLabel="Dismiss message"
          >
            <Text style={[styles.bannerActionText, { color: colors.textSecondary }]}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <View style={styles.searchRow}>
        <TextInput
          style={[
            styles.search,
            { backgroundColor: colors.surface, borderColor: colors.borderInput, color: colors.textPrimary },
          ]}
          value={search}
          onChangeText={setSearch}
          placeholder="Search the pantry"
          placeholderTextColor={colors.textTertiary}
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
    </View>
  );

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item, index) => `${item.id}:${index}`}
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
      renderItem={({ item }) => (
        <PantryRow
          item={item}
          today={today}
          selected={isSplit && item.id === selectedId}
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
  onBack: () => void;
  onSave: (item: PantryItemRecord, plan: Extract<EditPlan, { ok: true }>) => Promise<void>;
  onDelete: (item: PantryItemRecord) => void;
}

function PantryDetail({ item, items, usedCategories, today, onBack, onSave, onDelete }: DetailProps) {
  const { colors } = useAppTheme();
  const { isSplit } = useTwoPane();
  if (!item) {
    return (
      <View style={[styles.center, styles.flex, { backgroundColor: colors.background }]}>
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Select an item to edit it.</Text>
      </View>
    );
  }
  return (
    // key: a fresh form per item and per save, so a half-typed edit never leaks to the next item
    // and the form shows what was stored.
    <PantryEditor
      key={`${item.id}:${item.updated_at}`}
      item={item}
      items={items}
      usedCategories={usedCategories}
      today={today}
      onBack={isSplit ? undefined : onBack}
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
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingLeft: spacing.md,
  },
  bannerText: { flex: 1, fontSize: 14, fontWeight: '600', paddingVertical: spacing.sm },
  bannerAction: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  bannerActionText: { fontSize: 14, fontWeight: '600' },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  listContent: { paddingBottom: spacing.xxl },
});
