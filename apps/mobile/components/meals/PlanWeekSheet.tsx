import { usePresented } from '../../hooks/usePresented';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, TouchableOpacity, ScrollView, Modal, ActivityIndicator, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useKeptScroll } from '../../hooks/useKeptScroll';
import { useMealPlanReview } from '../../hooks/useMealPlanReview';
import { useAiPlan } from '../../hooks/useAiPlan';
import { useAnnounce } from '../../hooks/useAnnounce';
import { useApplyMealPlan } from '../../hooks/mutations/useMealPlan';
import {
  constraintsOf,
  excludedLines,
  formatSummary,
  groupRows,
  hasProposals,
  proposalCount,
  type ResultLines,
  type ReviewOptions,
  type RowAction,
  weekHasPast,
  type SlotKey,
} from '../../lib/meal-plan/review';
import { minuteOfDayNow } from '../../lib/dates';
import { PlanAiPanel } from './PlanAiPanel';
import { PlanSlotRow } from './PlanSlotRow';
import { FoodSettingsWarning } from './FoodSettingsWarning';
import { PlanSwapSheet } from './PlanSwapSheet';
import { PlanOptionsPanel } from './PlanOptionsPanel';
import { PlanShoppingSummary } from './PlanShoppingSummary';
import { PlanResultView } from './PlanResultView';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** First day of the week the Meals tab shows. */
  startDate: string;
}

/**
 * Plan my week (issue #80): options, a preview of the proposed meals with their
 * reasons, per-slot lock / swap (other ideas, PlanSwapSheet) / keep, Shuffle, the shopping summary and the
 * target list, and Apply. Apply calls applyMealPlan once, shows what it did,
 * and the sheet closes when the user taps Done. Planning is not an admin
 * action, so there is no PIN.
 *
 * At 900pt and wider (an iPad) the preview is on the left and the shopping
 * summary on the right, and the sheet is full screen; narrower it is one
 * scrolling column in a page sheet.
 */
export function PlanWeekSheet({ visible, onClose, startDate }: Props) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { breakpoint } = useBreakpoint();
  const wide = breakpoint === 'expanded';

  const { timezone } = useHousehold();
  const review = useMealPlanReview(startDate, visible);
  const { state, dispatch, choose, rows, rowsPending, preview, shoppingLists, targetList, assembled, applyOptions, loaded, data, latest } = review;
  const apply = useApplyMealPlan();

  // The slot whose other ideas are open.
  const [swapping, setSwapping] = useState<{ slot: SlotKey; minute: number } | null>(null);
  const closeSwap = useCallback(() => setSwapping(null), []);
  const [result, setResult] = useState<ResultLines | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A second tap before the first Apply finishes must not apply twice (isPending is a render value).
  const submittingRef = useRef(false);

  // A sheet that closes, or opens again, shows no earlier result or error.
  useEffect(() => {
    setResult(null);
    setError(null);
    setSwapping(null);
    submittingRef.current = false;
  }, [visible]);

  // Cancel waits while Apply runs: closing then would hide a write that is still going.
  const close = useCallback(() => {
    if (submittingRef.current) return;
    onClose();
  }, [onClose]);

  const onAction = useCallback(
    (key: SlotKey, action: RowAction) => {
      switch (action) {
        case 'lock':
          dispatch({ type: 'toggleLock', key });
          break;
        case 'swap':
          setSwapping({ slot: key, minute: minuteOfDayNow(timezone) });
          break;
        case 'keep':
        case 'replace':
          dispatch({ type: 'toggleOpen', key });
          break;
        case 'skip':
        case 'unskip':
          dispatch({ type: 'toggleSkip', key });
          break;
      }
    },
    [dispatch, timezone]
  );

  const onApply = async () => {
    if (!assembled || !applyOptions || submittingRef.current) return;
    submittingRef.current = true;
    setError(null);
    try {
      const outcome = await apply.mutateAsync({ plan: assembled, options: applyOptions });
      if (!outcome.ok) {
        setError(outcome.error.message);
        return;
      }
      setResult(formatSummary(outcome.summary, targetList?.name, data.categoryNames));
    } catch {
      setError('Could not apply the plan. Nothing was changed. Please try again.');
    } finally {
      submittingRef.current = false;
    }
  };

  const groups = useMemo(() => groupRows(rows), [rows]);
  const left = useMemo(() => excludedLines(state.plan, data.recipes), [state.plan, data.recipes]);
  const count = proposalCount(state, data);
  // Apply writes what is on the screen, so it waits for the rows too.
  const busy = state.busy || !loaded || rowsPending;
  // Not once Apply runs: a late answer must not change a plan that is being written.
  const ai = useAiPlan({ active: visible && !result && !apply.isPending, ready: !busy, state, data, latest, dispatch, onLeave: close });
  // The PIN pad cannot appear above this sheet, so the sheet steps aside for it.
  const modalVisible = usePresented(visible && !ai.aside);
  const scroll = useKeptScroll(ai.aside);
  useAnnounce(state.notice);
  const canApply = !busy && hasProposals(assembled) && !apply.isPending;
  const onChange = useCallback((patch: Partial<ReviewOptions>) => dispatch({ type: 'options', patch }), [dispatch]);

  const previewPane = (
    <View style={styles.previewBlock}>
      <View style={styles.previewHeader}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Plan
        </Text>
        <TouchableOpacity
          style={[styles.shuffle, { borderColor: accent }, busy && styles.dim]}
          onPress={() => dispatch({ type: 'shuffle' })}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Shuffle: plan the unlocked meals again"
          accessibilityState={{ disabled: busy }}
        >
          <Text style={[styles.shuffleText, { color: accent }]}>Shuffle</Text>
        </TouchableOpacity>
      </View>
      {busy ? (
        <View style={styles.busy} accessibilityLiveRegion="polite" accessibilityLabel="Planning">
          <ActivityIndicator color={accent} />
          <Text style={styles.muted}>Planning...</Text>
        </View>
      ) : null}
      <FoodSettingsWarning rules={constraintsOf(state, data)} />
      {state.notice ? (
        <TouchableOpacity
          style={styles.noticeButton}
          onPress={() => dispatch({ type: 'dismissNotice' })}
          accessibilityRole="button"
          accessibilityLabel={`${state.notice} Tap to dismiss.`}
        >
          <Text style={[styles.notice, { color: colors.dangerText }]} accessibilityLiveRegion="polite">
            {state.notice}
          </Text>
        </TouchableOpacity>
      ) : null}
      {loaded && data.recipes.length === 0 ? (
        <Text style={styles.muted}>Add some recipes first, then plan your week.</Text>
      ) : null}
      <View style={busy ? styles.dim : undefined}>
        {groups.map((group) => (
          <View key={group.date} style={styles.dayGroup}>
            <Text style={styles.dayTitle}>{group.day}</Text>
            {group.rows.map((row) => (
              <PlanSlotRow key={row.key} row={row} busy={busy} onAction={onAction} />
            ))}
          </View>
        ))}
      </View>
      {left.lines.length > 0 ? (
        <View style={styles.leftOut}>
          <Text style={styles.dayTitle}>Left out</Text>
          {left.lines.map((line) => (
            <Text key={line} style={styles.muted}>
              {line}
            </Text>
          ))}
          {left.more > 0 ? <Text style={styles.muted}>and {left.more} more</Text> : null}
        </View>
      ) : null}
    </View>
  );

  const shopping = (
    <PlanShoppingSummary options={state.options} onChange={onChange} lists={shoppingLists} preview={preview} busy={busy} />
  );
  const options = (
    <PlanOptionsPanel
      options={state.options}
      householdExclusions={data.food?.excludeIngredients}
      onChange={onChange}
      showPastOption={weekHasPast(state.options.startDate, data.today)}
    />
  );

  const aiPanel = <PlanAiPanel ai={ai} />;

  const applyBar = (
    <View style={styles.applyBar}>
      {error ? (
        <Text style={[styles.notice, { color: colors.dangerText }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <TouchableOpacity
        style={[styles.apply, { backgroundColor: accent }, !canApply && styles.dim]}
        onPress={onApply}
        disabled={!canApply}
        accessibilityRole="button"
        accessibilityLabel={`Apply plan, ${count} ${count === 1 ? 'meal' : 'meals'}`}
        accessibilityState={{ disabled: !canApply, busy: apply.isPending }}
      >
        {apply.isPending ? (
          <ActivityIndicator color={colors.textOnAccent} />
        ) : (
          <Text style={[styles.applyText, { color: colors.textOnAccent }]}>
            Apply {count} {count === 1 ? 'meal' : 'meals'}
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle={wide ? 'fullScreen' : 'pageSheet'}
      onRequestClose={close}
      onDismiss={ai.onDismiss}
    >
      <SafeAreaView style={styles.container} edges={wide ? ['top', 'bottom'] : ['bottom']}>
        <View style={styles.header}>
          <TouchableOpacity
            style={[styles.headerButton, apply.isPending && styles.dim]}
            onPress={close}
            disabled={apply.isPending}
            accessibilityRole="button"
            accessibilityLabel={result ? 'Close' : 'Cancel'}
            accessibilityState={{ disabled: apply.isPending }}
          >
            <Text style={styles.headerButtonText}>{result ? 'Close' : 'Cancel'}</Text>
          </TouchableOpacity>
          <Text style={styles.title} accessibilityRole="header">
            Plan my week
          </Text>
          <View style={styles.headerButton} />
        </View>

        {result ? (
          <PlanResultView result={result} onDone={close} />
        ) : wide ? (
          <>
            <View style={styles.panes}>
              <ScrollView {...scroll} style={styles.paneLeft} contentContainerStyle={styles.paneContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
                {options}
                {aiPanel}
                {previewPane}
              </ScrollView>
              <ScrollView style={styles.paneRight} contentContainerStyle={styles.paneContent}>
                {shopping}
              </ScrollView>
            </View>
            {applyBar}
          </>
        ) : (
          <>
            <ScrollView {...scroll} contentContainerStyle={styles.paneContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
              {options}
              {aiPanel}
              {previewPane}
              {shopping}
            </ScrollView>
            {applyBar}
          </>
        )}
        {swapping && visible && !result ? (
          <PlanSwapSheet
            slot={swapping.slot}
            minuteOfDay={swapping.minute}
            state={state}
            data={data}
            onChoose={choose}
            onClose={closeSwap}
          />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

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
    title: { fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    panes: { flex: 1, flexDirection: 'row' },
    paneLeft: { flex: 3, borderRightWidth: 1, borderRightColor: colors.border },
    paneRight: { flex: 2 },
    paneContent: { padding: spacing.lg, gap: spacing.lg },
    previewBlock: { gap: spacing.sm },
    previewHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary },
    shuffle: {
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: 18,
      borderRadius: 10,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    shuffleText: { fontSize: 15, fontWeight: '600' },
    busy: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    muted: { fontSize: 14, color: colors.textSecondary },
    notice: { fontSize: 14 },
    noticeButton: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    dayGroup: { gap: spacing.sm, marginTop: spacing.sm },
    dayTitle: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    leftOut: { gap: 4, marginTop: spacing.md },
    applyBar: {
      padding: spacing.lg,
      gap: spacing.sm,
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    apply: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    applyText: { fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
  });
