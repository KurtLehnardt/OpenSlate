import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RecipeCheck, RemovedAdvice } from '@skylite/shared';
import { Text } from '../ui/Text';
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme';
import { ALLERGY_DISCLAIMER } from '../../lib/meal-plan/settings';
import { CHECK_THESE, CONFIRM_LABEL, COOK_THROUGH, REVIEW_TEXT, REVIEW_TITLE, cannotSaveText, removedText, reviewLine, unconfirmedText } from '../../lib/recipe-ideas/check-text';

interface GeneratedReviewProps {
  /** The check of the text that is in the form now. */
  check: RecipeCheck;
  removed: readonly RemovedAdvice[];
  ticked: boolean;
  onTick: (ticked: boolean) => void;
}

/** Above the fields of a recipe that an AI wrote: what the check found, and the box a person ticks. */
export function GeneratedReview({ check, removed, ticked, onTick }: GeneratedReviewProps) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.box}>
      <Text style={styles.title} accessibilityRole="header">
        {REVIEW_TITLE}
      </Text>
      <Text style={styles.text}>{REVIEW_TEXT}</Text>
      <Text style={styles.text}>{ALLERGY_DISCLAIMER}</Text>
      {removedText(removed).map((line) => (
        <Text key={line} style={styles.text}>
          {line}
        </Text>
      ))}
      {check.ok ? (
        <>
          {check.cookThrough ? <Text style={styles.text}>{COOK_THROUGH}</Text> : null}
          {check.unconfirmed.map((tag) => (
            <Text key={tag} style={styles.text}>
              {unconfirmedText(tag)}
            </Text>
          ))}
          {check.review.length > 0 ? (
            <View style={styles.list}>
              <Text style={styles.title}>{`${CHECK_THESE} (${check.review.length})`}</Text>
              {check.review.map((item) => (
                <Text key={reviewLine(item)} style={styles.line}>
                  {reviewLine(item)}
                </Text>
              ))}
            </View>
          ) : null}
          {check.mustConfirm ? (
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
        </>
      ) : (
        <Text style={styles.warning} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {cannotSaveText(check.problem)}
        </Text>
      )}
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
  warning: { fontSize: 14, fontWeight: '600', color: colors.dangerText, marginTop: 6 },
  tick: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TAP_TARGET },
  tickText: { flex: 1, fontSize: 16, fontWeight: '600', color: colors.textPrimary },
});
