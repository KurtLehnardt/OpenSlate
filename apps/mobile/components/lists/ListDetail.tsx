import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  RefreshControl,
  Platform,
  KeyboardAvoidingView,
  Keyboard,
  AccessibilityInfo,
  useWindowDimensions,
  ActionSheetIOS,
  findNodeHandle,
} from 'react-native';
import { Text, TextInput, useTextSize } from '../ui/Text';
import { TEXT_SCALE } from '../../lib/text-size';
import { Stack, useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useListDetailQuery } from '../../hooks/queries/useListsQuery';
import { useKrogerLabs } from '../../hooks/useKrogerLabs';
import { useUnsavedInput } from '../../hooks/useUnsavedInput';
import { entryVisible } from '../../lib/grocery/kroger/entry';
import {
  useAddItem,
  useChangeSections,
  useClearChecked,
  useDeleteList,
  useOrganizeList,
  useOrganizePreview,
  useUpdateList,
} from '../../hooks/mutations/useListMutations';
import { ListItemRow } from './ListItemRow';
import { ListFormModal } from './ListFormModal';
import { SectionHeading } from './SectionHeading';
import { SectionsSheet } from './SectionsSheet';
import { MoveItemSheet } from './MoveItemSheet';
import { createAfterDismiss } from '../../lib/after-dismiss';
import { organizeNotice, organizePrompt, type OrganizePlan } from '../../lib/list-organize';
import { listRows, sectionOf, type ListRow } from '../../lib/list-sections';
import { listChanges } from '../../hooks/mutations/listInput';
import { listColorName, listColorOf } from '../../lib/list-colors';
import { confirmDelete } from '../../lib/delete-guard';
import { readableOnLoose, useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme';
import type { ListItemRecord } from '../../lib/db/rows';
import type { ListSection } from '../../lib/db/repos/types';
import {
  DEFAULT_LIST_TYPE,
  LIST_TYPES,
  LIST_TYPE_ICONS,
  LIST_TYPE_LABELS,
  listTypeOf,
  type ListType,
} from '../../lib/list-types';
import {
  clearCheckedAccessibilityLabel,
  clearCheckedLabel,
  clearCheckedPrompt,
  clearedMessage,
  countChecked,
} from '../../lib/list-clear';

/** How long the "Removed N items" confirmation stays up. */
const NOTICE_MS = 3000;
/** The pushed screen's bar is 44pt high on a phone: its name grows with the text size only as far as that holds it. */
const HEADER_MAX_FONT_SCALE = 1.6;
/** Room the back button, or "More", takes at one end of that bar, with its margins. */
const HEADER_SIDE = 72;

type ListDraft = { name: string; color: string | null };
type Row = ListRow<ListSection, ListItemRecord>;
const NO_SECTIONS: ListSection[] = [];
const NO_ITEMS: ListItemRecord[] = [];

interface ListDetailProps {
  id: string | undefined;
  /**
   * true when rendered inside the Lists tab's detail pane. There is no stack
   * header there, so the name and Delete button get an in-pane header and the
   * add bar moves to the top of the pane, clear of the keyboard.
   */
  embedded?: boolean;
  /** Called after the list has been deleted. The route passes router.back. */
  onDeleted?: (id: string) => void;
  /** true asks for the keyboard in the add field, once the list is there. Nothing is added. */
  focusAdd?: boolean;
  /** Called once `focusAdd` has been answered, also when there is no such list. */
  onAddFocused?: () => void;
}

/**
 * First-render guess of the stack header height above a pushed (non-modal)
 * screen, used until the real offset has been measured. Mirrors
 * @react-navigation/elements getDefaultHeaderHeight: 50pt on iPad, 32pt on a
 * landscape iPhone, else 44pt, plus the top inset. Android: 56dp plus the
 * status bar.
 */
function stackHeaderHeight(topInset: number, landscape: boolean): number {
  if (Platform.OS === 'ios') {
    const bar = Platform.isPad ? 50 : landscape ? 32 : 44;
    return bar + topInset;
  }
  return 56 + topInset;
}

const moveFailed = (err: unknown) => Alert.alert('Could not move the item', err instanceof Error ? err.message : 'Please try again.');
const organizeFailed = (err: unknown) => Alert.alert('Could not organize the list', err instanceof Error ? err.message : 'Please try again.');

export function ListDetail({ id, embedded = false, onDeleted, focusAdd = false, onAddFocused }: ListDetailProps) {
  const { accent, colors } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['addBar', 'clearBar', 'embeddedHeader']), [colors, roomy]);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { data: list, isLoading, refetch } = useListDetailQuery(id);
  const addItem = useAddItem();
  const deleteList = useDeleteList();
  const updateList = useUpdateList();
  const clearChecked = useClearChecked();
  const changeSections = useChangeSections();
  const organizePreview = useOrganizePreview();
  const organize = useOrganizeList();
  // Set from the tap until the question is up: a double tap asks once.
  const asking = useRef(false);
  const router = useRouter();
  const krogerLabsOn = useKrogerLabs();

  const [newItemText, setNewItemText] = useState('');
  useUnsavedInput(newItemText.trim() !== '');
  // The Edit list dialog: what it opened with and what it holds now; null while closed.
  const [edit, setEdit] = useState<{ opened: ListDraft; draft: ListDraft } | null>(null);
  const saving = useRef(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  // Sections (#250). A list without any is drawn, reordered and added to as before.
  const sections = list?.sections ?? NO_SECTIONS;
  const listItems = list?.items ?? NO_ITEMS;
  const rows = useMemo(() => listRows(sections, listItems), [sections, listItems]);
  const sectioned = sections.length > 0;
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [afterEdit] = useState(() => createAfterDismiss());
  useEffect(() => () => afterEdit.cancel(), [afterEdit]);
  // The section new items go into. Gone with the section, also when another device deletes it.
  const [targetId, setTargetId] = useState<string | null>(null);
  const target = sections.find((s) => s.id === targetId) ?? null;
  const addInput = useRef<TextInput>(null);
  // As it was when the screen opened: `focusAdd` is used up once the list is read, which may be before the screen is on.
  const [autoFocus] = useState(focusAdd);
  const listRef = useRef<FlatList<Row>>(null);
  const latestRows = useRef(rows);
  latestRows.current = rows;

  // undefined until the list is read, false when there is none.
  const found = list === undefined ? undefined : list !== null;
  useEffect(() => {
    if (!focusAdd || found === undefined) return;
    if (found) addInput.current?.focus();
    onAddFocused?.();
  }, [focusAdd, found, onAddFocused]);

  // Keep the heading of that section in view, above the keyboard once it is up.
  const shownTarget = target?.id;
  useEffect(() => {
    if (!shownTarget) return;
    const show = () => {
      const index = latestRows.current.findIndex((r) => r.kind === 'section' && r.section.id === shownTarget);
      if (index >= 0) listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 });
    };
    show();
    const up = Keyboard.addListener('keyboardDidShow', show);
    return () => up.remove();
  }, [shownTarget]);
  // Window y of the pushed screen's content (where the KeyboardAvoidingView
  // starts), i.e. the real header height. null until measured.
  const [measuredOffset, setMeasuredOffset] = useState<number | null>(null);
  const frameRef = useRef<View>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // While the keyboard covers the home indicator the add bar's bottom inset is
  // dead space; drop it then and restore it when the keyboard goes away.
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setKeyboardVisible(true)
    );
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setKeyboardVisible(false)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );

  const measureFrame = useCallback(() => {
    // KeyboardAvoidingView is a class component without measureInWindow, so
    // its plain wrapper View is measured instead; both start at the same y.
    frameRef.current?.measureInWindow((_x, y) => {
      if (Number.isFinite(y)) setMeasuredOffset((prev) => (prev === y ? prev : y));
    });
  }, []);

  const handleAddItem = async () => {
    if (!newItemText.trim() || !id) return;
    await addItem.mutateAsync({ listId: id, text: newItemText.trim(), sectionId: target?.id });
    setNewItemText('');
  };

  // The PIN first when one is set, on every device (issue #366, lib/delete-guard.ts), then the question.
  const handleDeleteList = () => {
    void confirmDelete(
      'list',
      { title: 'Delete List', message: `Are you sure you want to delete "${list?.name}"?` },
      () => {
        if (!id) return;
        deleteList
          .mutateAsync(id)
          .then(() => onDeleted?.(id))
          .catch((err) => Alert.alert('Could not delete the list', err instanceof Error ? err.message : 'Please try again.'));
      },
      { alert: Alert.alert }
    );
  };

  const checkedCount = countChecked(list?.items ?? []);
  const clearLabel = clearCheckedLabel(checkedCount);

  const showNotice = (message: string) => {
    setNotice(message);
    // Android: the notice's live region already speaks it; announcing too would read it twice.
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const handleClearChecked = () => {
    if (!id || checkedCount === 0) return;
    const { title, message } = clearCheckedPrompt(checkedCount);
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          clearChecked.mutate(
            { listId: id },
            {
              onSuccess: (removed) => showNotice(clearedMessage(removed)),
              onError: (err) =>
                Alert.alert('Could not clear checked items', err instanceof Error ? err.message : 'Please try again.'),
            }
          );
        },
      },
    ]);
  };

  // "Organize" (#251): the question says what will happen; as with "Clear checked", no PIN.
  const askToOrganize = (listId: string, plan: OrganizePlan) => {
    const { title, message, nothing } = organizePrompt(plan);
    if (nothing) {
      Alert.alert(title, message);
      return;
    }
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Organize',
        onPress: () =>
          organize.mutate(
            { listId, asked: plan },
            {
              // Not done: the list changed while the question was up, so the new one is asked.
              onSuccess: (r) => (r.done ? showNotice(organizeNotice(r.plan)) : askToOrganize(listId, r.plan)),
              onError: organizeFailed,
            }
          ),
      },
    ]);
  };

  const handleOrganize = async () => {
    if (!id || asking.current) return;
    asking.current = true;
    try {
      askToOrganize(id, await organizePreview.mutateAsync(id));
    } catch (err) {
      organizeFailed(err);
    } finally {
      asking.current = false;
    }
  };

  const handleEdit = () => {
    if (!list) return;
    const opened = { name: list.name, color: list.color };
    setEdit({ opened, draft: opened });
  };

  const changeDraft = (patch: Partial<ListDraft>) =>
    setEdit((e) => (e ? { ...e, draft: { ...e.draft, ...patch } } : e));

  /** Resolves true once the dialog is closed and the list is still there. */
  const handleSaveEdit = async (): Promise<boolean> => {
    // The button and the return key can both fire before the dialog is gone.
    if (!edit || !id || !edit.draft.name.trim() || saving.current) return false;
    const changes = listChanges(edit.opened, edit.draft);
    saving.current = true;
    try {
      // The list can be deleted on another device while the dialog is open: the query is then empty, or the update finds no row.
      const gone = !list || (!!changes && (await updateList.mutateAsync({ id, ...changes })) === null);
      if (gone) Alert.alert('The list no longer exists', 'It was deleted, perhaps on another device. Nothing was saved.');
      setEdit(null);
      return !gone;
    } catch (err) {
      Alert.alert('Could not save the list', err instanceof Error ? err.message : 'Please try again.');
      return false;
    } finally {
      saving.current = false;
    }
  };

  // iOS presents one modal at a time: the sheet opens once the dialog is gone.
  const handleOpenSections = async () => {
    if (await handleSaveEdit()) afterEdit.arm(() => setSectionsOpen(true));
  };

  const handleAddToSection = useCallback((sectionId: string) => {
    setTargetId(sectionId);
    addInput.current?.focus();
  }, []);

  const moving = listItems.find((i) => i.id === movingId) ?? null;
  const handlePickSection = (section: ListSection | null) => {
    setMovingId(null);
    if (!id || !moving || sectionOf(moving, sections) === section) return;
    changeSections.mutate(
      { listId: id, change: { type: 'moveItem', itemId: moving.id, sectionId: section?.id ?? null } },
      {
        onSuccess: () => AccessibilityInfo.announceForAccessibility(section ? `Moved to ${section.name}` : 'Moved out of its section'),
        onError: moveFailed,
      }
    );
  };

  const listType: ListType = (list && listTypeOf(list)) ?? DEFAULT_LIST_TYPE;

  const handleChangeType = () => {
    if (!id || !list) return;
    Alert.alert('List type', 'Only shopping lists are offered when adding recipe ingredients or sending items to a store.', [
      ...LIST_TYPES.map((t) => ({
        text: t === listType ? `${LIST_TYPE_LABELS[t]} (current)` : LIST_TYPE_LABELS[t],
        onPress: () => {
          if (t === listType) return;
          updateList.mutate(
            { id, list_type: t },
            {
              onError: (err) =>
                Alert.alert(
                  'Could not change the list type',
                  err instanceof Error ? err.message : 'Please try again.'
                ),
            }
          );
        },
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const handleMoveItem = useCallback(
    (index: number, direction: 'up' | 'down') => {
      if (!list || !id) return;
      const item = list.items[index];
      if (item) changeSections.mutate({ listId: id, change: { type: 'shiftItem', itemId: item.id, direction } }, { onError: moveFailed });
    },
    [list, id, changeSections]
  );

  // `onMove` must stay referentially stable or React.memo on ListItemRow is a
  // no-op — the previous inline `onMoveUp`/`onMoveDown` arrows changed every render.
  const renderItem = useCallback(
    ({ item: row, index }: { item: Row; index: number }) =>
      row.kind === 'section' ? (
        <SectionHeading section={row.section} onAdd={handleAddToSection} />
      ) : (
        <ListItemRow
          item={row.item}
          listId={id!}
          index={index}
          isFirst={row.first}
          isLast={row.last}
          // The index is a place among the items only while there are no headings.
          onMove={sectioned ? undefined : handleMoveItem}
          onMore={sectioned ? setMovingId : undefined}
        />
      ),
    [id, sectioned, handleMoveItem, handleAddToSection]
  );

  // The pushed screen's bar (issue #481) holds back, the name and "More". iOS centres the name and does not shorten it
  // by itself, so it is kept off both ends here.
  const titleMaxWidth = width - insets.left - insets.right - 2 * HEADER_SIDE;
  const moreRef = useRef<React.ComponentRef<typeof TouchableOpacity>>(null);
  const handleMore = () => {
    if (!list) return;
    const typeLabel = `List type: ${LIST_TYPE_LABELS[listType]}`;
    if (Platform.OS === 'ios') {
      // On an iPad the sheet is a popover: it points at the button.
      const anchor = Platform.isPad ? (findNodeHandle(moreRef.current) ?? undefined) : undefined;
      ActionSheetIOS.showActionSheetWithOptions(
        // No title: with large text on a phone on its side the name would push "Delete list" off the screen.
        { options: [typeLabel, 'Delete list', 'Cancel'], cancelButtonIndex: 2, destructiveButtonIndex: 1, anchor },
        (index) => {
          if (index === 0) handleChangeType();
          else if (index === 1) handleDeleteList();
        }
      );
    } else {
      Alert.alert(list.name, undefined, [
        { text: typeLabel, onPress: handleChangeType },
        { text: 'Delete list', style: 'destructive', onPress: handleDeleteList },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  // null: no colour, and the name is plain text.
  const color = list ? listColorOf(list) : null;
  // In the native header bar (the pushed list screen) the name shares a fixed height with the back button and "More",
  // so it takes no more than Large of the text size setting.
  const headerTextCap = embedded ? undefined : TEXT_SCALE.large;
  const nameText = (
    <Text
      maxTextScale={headerTextCap}
      style={[styles.headerTitle, embedded && styles.embeddedTitle, color ? { color: readableOnLoose(color) } : null]}
      numberOfLines={1}
      maxFontSizeMultiplier={embedded ? undefined : HEADER_MAX_FONT_SCALE}
    >
      {list?.name ?? 'List'}
    </Text>
  );
  const title = (
    <TouchableOpacity
      onPress={handleEdit}
      accessibilityRole="button"
      accessibilityLabel={`List name: ${list?.name}${color ? `, ${listColorName(color)}` : ''}. Tap to edit`}
      style={embedded ? styles.embeddedTitleButton : [styles.titleButton, { maxWidth: titleMaxWidth }]}
    >
      {color ? (
        <View testID="list-color-pill" style={[styles.colorPill, embedded && styles.colorPillEmbedded, { backgroundColor: color }]}>
          {nameText}
        </View>
      ) : (
        nameText
      )}
    </TouchableOpacity>
  );

  const editModal = (
    <ListFormModal
      visible={!!edit}
      title="Edit list"
      name={edit?.draft.name ?? ''}
      onChangeName={(name) => changeDraft({ name })}
      color={edit?.draft.color ?? null}
      onChangeColor={(next) => changeDraft({ color: next })}
      sections={{ text: sectioned ? 'Edit sections' : 'Add sections', onPress: handleOpenSections }}
      onDismiss={() => afterEdit.dismissed()}
      submitText="Save"
      submitLabel="Save list"
      onSubmit={handleSaveEdit}
      onCancel={() => setEdit(null)}
    />
  );

  const sheets = (
    <>
      <SectionsSheet
        visible={sectionsOpen && !!list}
        listId={id}
        sections={sections}
        items={listItems}
        onClose={() => setSectionsOpen(false)}
      />
      <MoveItemSheet
        item={moving}
        sections={sections}
        items={listItems}
        onShift={(direction) =>
          id && moving && changeSections.mutate({ listId: id, change: { type: 'shiftItem', itemId: moving.id, direction } }, { onError: moveFailed })
        }
        onPick={handlePickSection}
        onClose={() => setMovingId(null)}
      />
    </>
  );

  const typeButton = (
    <TouchableOpacity
      onPress={handleChangeType}
      style={styles.typeButton}
      accessibilityRole="button"
      accessibilityLabel={`List type: ${LIST_TYPE_LABELS[listType]}. Tap to change`}
      disabled={!list}
    >
      <MaterialCommunityIcons name={LIST_TYPE_ICONS[listType]} size={18} color={accent} />
      <Text style={[styles.typeButtonText, { color: accent }]}>{LIST_TYPE_LABELS[listType]}</Text>
    </TouchableOpacity>
  );

  // Labs: send a shopping list to the user's Kroger cart. Shopping lists only, and only with the Labs switch on.
  const showKroger = !!list && entryVisible({ labsOn: krogerLabsOn, listType });
  const krogerButton = showKroger ? (
    <TouchableOpacity
      onPress={() => router.push({ pathname: '/grocery/kroger-send', params: { listId: id } } as never)}
      style={styles.typeButton}
      accessibilityRole="button"
      accessibilityLabel="Send to Kroger"
      accessibilityHint="Search Kroger for the unchecked items and add the ones you pick to your Kroger cart"
    >
      <MaterialCommunityIcons name="cart-arrow-right" size={18} color={accent} />
      <Text style={[styles.typeButtonText, { color: accent }]}>Send to Kroger</Text>
    </TouchableOpacity>
  ) : null;

  const deleteButton = (
    <TouchableOpacity
      onPress={handleDeleteList}
      style={styles.deleteButton}
      accessibilityRole="button"
      accessibilityLabel="Delete list"
    >
      <Text style={styles.deleteButtonText}>Delete</Text>
    </TouchableOpacity>
  );

  const moreButton = (
    <TouchableOpacity
      ref={moreRef}
      onPress={handleMore}
      style={styles.moreButton}
      accessibilityRole="button"
      accessibilityLabel="More"
      accessibilityHint="List type and delete"
      disabled={!list}
    >
      <Ionicons name="ellipsis-horizontal-circle-outline" size={24} color={accent} />
    </TouchableOpacity>
  );
  // On the pushed screen "Send to Kroger" stays in sight, in the row below the bar.
  const krogerBelow = !embedded && showKroger;

  const addBar = (
    <View
      style={[
        styles.addBar,
        embedded
          ? styles.addBarTop
          : [styles.addBarBottom, { paddingBottom: keyboardVisible ? 12 : insets.bottom + 12 }],
      ]}
    >
      {target ? (
        <TouchableOpacity
          style={styles.target}
          onPress={() => setTargetId(null)}
          accessibilityRole="button"
          accessibilityLabel={`Adding to ${target.name}`}
          accessibilityHint="Double tap to add without a section"
        >
          <Text style={styles.targetText} numberOfLines={1}>
            {target.name}
          </Text>
          <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
        </TouchableOpacity>
      ) : null}
      <TextInput
        ref={addInput}
        // On the first display: the native view waits until it is on screen, which `focus()` above does not.
        autoFocus={autoFocus}
        style={styles.addInput}
        placeholderTextColor={colors.placeholder}
        value={newItemText}
        onChangeText={setNewItemText}
        placeholder="Add item..."
        accessibilityLabel={target ? `Add item to ${target.name}` : 'Add item to list'}
        onSubmitEditing={handleAddItem}
        returnKeyType="done"
      />
      <TouchableOpacity
        style={[styles.addButton, { backgroundColor: accent }, !newItemText.trim() && styles.addButtonDisabled]}
        onPress={handleAddItem}
        accessibilityRole="button"
        accessibilityLabel="Add item"
        disabled={!newItemText.trim()}
      >
        <Text style={styles.addButtonText}>Add</Text>
      </TouchableOpacity>
    </View>
  );

  // Shopping lists with items. Not while a phone's keyboard is up: there is little room, and nobody is tidying then.
  const showOrganize = !!list && listType === 'shopping' && listItems.length > 0 && (embedded || !keyboardVisible);

  // Beside "Organize" the notice has a line of its own, under the buttons: a long one would move "Clear checked".
  const noticeLast = showOrganize || krogerBelow;
  const noticeText = notice ? (
    <Text style={[styles.notice, noticeLast && styles.noticeBelow]} accessibilityLiveRegion="polite">
      {notice}
    </Text>
  ) : null;

  const clearBar =
    krogerBelow || showOrganize || clearLabel || notice ? (
      <View style={styles.clearBar}>
        {krogerBelow ? krogerButton : null}
        {showOrganize ? (
          <TouchableOpacity
            onPress={handleOrganize}
            style={[styles.barButton, organize.isPending && styles.clearButtonDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Organize"
            accessibilityHint="Merges duplicate items and sorts the list by grocery category, after asking"
            accessibilityState={{ disabled: organize.isPending }}
            disabled={organize.isPending}
          >
            <MaterialCommunityIcons name="sort-variant" size={18} color={accent} />
            <Text style={[styles.typeButtonText, { color: accent }]}>Organize</Text>
          </TouchableOpacity>
        ) : null}
        {noticeLast ? null : noticeText}
        {clearLabel ? (
          <TouchableOpacity
            onPress={handleClearChecked}
            style={[styles.barButton, styles.clearButton, clearChecked.isPending && styles.clearButtonDisabled]}
            accessibilityRole="button"
            accessibilityLabel={clearCheckedAccessibilityLabel(checkedCount)}
            accessibilityState={{ disabled: clearChecked.isPending }}
            disabled={clearChecked.isPending}
          >
            <MaterialCommunityIcons name="check-all" size={18} color={colors.dangerText} />
            <Text style={styles.clearButtonText}>{clearLabel}</Text>
          </TouchableOpacity>
        ) : null}
        {noticeLast ? noticeText : null}
      </View>
    ) : null;

  const items = (
    <FlatList
      ref={listRef}
      testID="list-items"
      data={rows}
      renderItem={renderItem}
      keyExtractor={(row) => (row.kind === 'section' ? row.section.id : row.item.id)}
      // The heading that was tapped is on the screen, so its place is known; without this handler a miss would throw.
      onScrollToIndexFailed={() => undefined}
      keyboardShouldPersistTaps="handled"
      // In the pane there is no KeyboardAvoidingView; the scroll view insets itself.
      automaticallyAdjustKeyboardInsets={embedded}
      contentContainerStyle={rows.length === 0 ? styles.emptyContainer : undefined}
      ListEmptyComponent={
        isLoading ? null : (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No items</Text>
            <Text style={styles.emptySubtext}>{embedded ? 'Add an item above' : 'Add an item below'}</Text>
          </View>
        )
      }
      ListFooterComponent={
        sectioned ? (
          <TouchableOpacity
            style={styles.editSections}
            onPress={() => setSectionsOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Edit sections"
          >
            <Text style={[styles.typeButtonText, { color: accent }]}>Edit sections</Text>
          </TouchableOpacity>
        ) : null
      }
      refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
    />
  );

  if (embedded) {
    return (
      <View style={styles.container}>
        <View style={styles.embeddedHeader}>
          <View style={styles.embeddedTitleWrap}>{title}</View>
          {typeButton}
          {krogerButton}
          {deleteButton}
        </View>
        {addBar}
        {clearBar}
        {items}
        {editModal}
        {sheets}
      </View>
    );
  }

  return (
    <View ref={frameRef} collapsable={false} onLayout={measureFrame} style={styles.container}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={measuredOffset ?? stackHeaderHeight(insets.top, width > height)}
      >
        <Stack.Screen
          options={{
            headerTitle: () => title,
            // Always this one item, from the first frame and on every device: iOS keeps the width of the first one put
            // here, so anything that changed later could be out of reach or cover the back button.
            headerRight: () => moreButton,
          }}
        />
        {/* On a phone on its side the keyboard leaves room for this bar or for the section being added to. */}
        {target && keyboardVisible ? null : clearBar}
        {items}
        {addBar}
      </KeyboardAvoidingView>
      {editModal}
      {sheets}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  titleButton: {
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
  colorPill: {
    maxWidth: '100%',
    // Narrow in the stack header, where an iPhone leaves the name little room.
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  colorPillEmbedded: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  embeddedHeader: {
    flexDirection: 'row',
    // Large text: the buttons go on a further line instead of leaving the name no room.
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 4,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  embeddedTitleWrap: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 120,
  },
  embeddedTitleButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  embeddedTitle: {
    fontSize: 20,
  },
  typeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    minHeight: 44,
    justifyContent: 'center',
    maxWidth: '100%',
  },
  typeButtonText: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '500',
  },
  moreButton: {
    minWidth: MIN_TAP_TARGET,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 44,
    justifyContent: 'center',
  },
  deleteButtonText: {
    fontSize: 15,
    color: colors.dangerText,
    fontWeight: '500',
  },
  clearBar: {
    flexDirection: 'row',
    alignItems: 'center',
    // With large text the two buttons do not fit side by side on a phone.
    flexWrap: 'wrap',
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  clearButton: {
    marginLeft: 'auto',
  },
  barButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    justifyContent: 'center',
    maxWidth: '100%',
  },
  clearButtonDisabled: {
    opacity: 0.45,
  },
  clearButtonText: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '500',
    color: colors.dangerText,
  },
  notice: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '500',
    color: colors.successText,
  },
  noticeBelow: {
    width: '100%',
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  empty: {
    alignItems: 'center',
    padding: 32,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textTertiary,
  },
  emptySubtext: {
    fontSize: 14,
    color: colors.textTertiary,
    marginTop: 4,
  },
  addBar: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: colors.surface,
  },
  addBarBottom: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  addBarTop: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  target: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '40%',
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 12,
    marginRight: 8,
    borderRadius: 10,
    backgroundColor: colors.primaryLight,
  },
  targetText: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  editSections: {
    alignSelf: 'flex-start',
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 20,
    marginTop: 12,
    marginBottom: 24,
  },
  addInput: {
    flex: 1,
    backgroundColor: colors.surfaceSecondary,
    color: colors.textPrimary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    minHeight: 44,
    marginRight: 8,
  },
  addButton: {
    borderRadius: 10,
    paddingHorizontal: 20,
    justifyContent: 'center',
    minHeight: 44,
  },
  addButtonDisabled: {
    opacity: 0.45,
  },
  addButtonText: {
    color: colors.textOnAccent,
    fontWeight: '600',
    fontSize: 16,
  },
});
