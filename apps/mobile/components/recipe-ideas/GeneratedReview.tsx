import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RecipeCheck, RemovedAdvice } from '@skylite/shared';
import { Text } from '../ui/Text';
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme';
import { ALLERGY_DISCLAIMER } from '../../lib/meal-plan/settings';
import {
  CHECK_THESE, CONFIRM_LABEL, CONFIRM_TITLE, COOK_THROUGH, missingText, REVIEW_TEXT, REVIEW_TITLE, cannotSaveText, checkForText, notEnforcedText, removedText, reviewLine, unconfirmedText,
} from '../../lib/recipe-ideas/check-text';

/**
 * Above the fields of a recipe that an AI wrote: what it is, and what OpenSlate did with it. `missing` are the foods in
 * it that somebody said they don't have.
 */
export function GeneratedReview({ check, removed, missing }: { check: RecipeCheck; removed: readonly RemovedAdvice[]; missing: readonly string[] }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const notThere = missingText(missing);
  const lines = [REVIEW_TEXT, ALLERGY_DISCLAIMER, ...(notThere ? [notThere] : []), ...removedText(removed), ...(check.ok && check.cookThrough ? [COOK_THROUGH] : [])];
  return (
    <View style={styles.box}>
      <Text style={styles.title} accessibilityRole="header">
        {REVIEW_TITLE}
      </Text>
      {lines.map((line) => (
        <Text key={line} style={styles.text}>
          {line}
        </Text>
      ))}
    </View>
  );
}

interface GeneratedConfirmProps {
  /** The check of the text that is in the form now. */
  check: RecipeCheck;
  ticked: boolean;
  onTick: (ticked: boolean) => void;
}

/**
 * Right below the ingredients and the steps: the family's rules by name, what the check could not judge, and the
 * box a person ticks. In a household with food rules it is always there, because no check knows every food.
 */
export function GeneratedConfirm({ check, ticked, onTick }: GeneratedConfirmProps) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (!check.ok) {
    return (
      <View style={styles.box}>
        <Text style={styles.warning} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {cannotSaveText(check.problem)}
        </Text>
      </View>
    );
  }
  const { mustConfirm, review } = check;
  if (!mustConfirm && review.length === 0) return null;
  return (
    <View style={styles.box}>
      {mustConfirm ? (
        <>
          <Text style={styles.title} accessibilityRole="header">
            {CONFIRM_TITLE}
          </Text>
          {checkForText(check.rules).map((line) => (
            <Text key={line} style={styles.line}>
              {line}
            </Text>
          ))}
          {[...check.notEnforced.map(notEnforcedText), ...check.unconfirmed.map(unconfirmedText)].map((line) => (
            <Text key={line} style={styles.text}>
              {line}
            </Text>
          ))}
        </>
      ) : null}
      {review.length > 0 ? (
        <View style={styles.list}>
          <Text style={styles.title}>{`${CHECK_THESE} (${review.length})`}</Text>
          {review.map((item) => (
            <Text key={reviewLine(item)} style={styles.line}>
              {reviewLine(item)}
            </Text>
          ))}
        </View>
      ) : null}
      {mustConfirm ? (
        <TouchableOpacity
          style={styles.tick}
          onPress={() => onTick(!ticked)}
          accessibilityRole="checkbox"
          accessibilityLabel={CONFIRM_LABEL}
          accessibilityState={{ checked: ticked }}
        >
          <Ionicons name={ticked ? 'checkbox' : 'square-outline'} size={24} color={accent} />
          <Text style={styles.tickText}>{CONFIRM_LABEL}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  box: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginTop: 12,
    gap: 6,
  },
  title: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
  text: { fontSize: 14, color: colors.textSecondary },
  list: { gap: 4, marginTop: 6 },
  line: { fontSize: 14, color: colors.textPrimary },
  warning: { fontSize: 14, fontWeight: '600', color: colors.dangerText },
  tick: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TAP_TARGET },
  tickText: { flex: 1, fontSize: 16, fontWeight: '600', color: colors.textPrimary },
});
