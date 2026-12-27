import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../ui/Text';
import { CustomRepeatEditor } from '../events/CustomRepeatEditor';
import { useAppTheme, type Palette } from '../../theme';
import { describeCustomRepeat, weekdayOf, type CustomRepeat } from '../../lib/event-repeat';
import { dayKeyLabel } from '../../lib/dates';
import { endOfCustom, MEAL_REPEAT_END_KINDS, MEAL_REPEAT_FREQS, mealMaxInterval, mealRepeatValueProblem } from '../../lib/meal-repeat';

export interface MealRepeatEditorProps {
  value: CustomRepeat;
  /** The first day the repeat applies to ('YYYY-MM-DD'): its weekday is shown selected and locked. */
  anchor: string;
  onChange: (next: CustomRepeat) => void;
  /**
   * The earliest end that still shows a day (a meal's own repeat, whose first day is skipped;
   * lib/meal-repeat.ts firstRepeatDayAfter). "On a date" starts there, and an earlier end is refused.
   */
  minEnd?: string | null;
}

/**
 * The repeat of a meal (docs/specs/meal-planner-depth.md 10.2): the event
 * form's CustomRepeatEditor trimmed by props to Daily (every day) and Weekly
 * (every 1 to 4 weeks), no "after a number of times" end, "On a date" stored
 * in end_date, and the first day's weekday selected and locked. Under it, the
 * repeat in words (describeCustomRepeat) and the reason it cannot be saved.
 */
export function MealRepeatEditor({ value, anchor, onChange, minEnd = null }: MealRepeatEditorProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const problem = mealRepeatValueProblem(value, anchor, minEnd);
  const end = endOfCustom(value);
  const summary = `${describeCustomRepeat({ ...value, end: { kind: 'never' } })}${end ? `, until ${dayKeyLabel(end)}` : ''}`;
  return (
    <View testID="meal-repeat-editor">
      <Text style={styles.sectionTitle} accessibilityRole="header">
        Repeat
      </Text>
      <CustomRepeatEditor
        value={value}
        startDate={anchor}
        onChange={onChange}
        freqs={MEAL_REPEAT_FREQS}
        maxInterval={mealMaxInterval}
        endKinds={MEAL_REPEAT_END_KINDS}
        lockedDay={weekdayOf(anchor)}
        defaultEndDate={minEnd ?? undefined}
      />
      <Text style={styles.summary} testID="meal-repeat-summary">
        {summary}
      </Text>
      {problem ? (
        <Text style={styles.problem} accessibilityLiveRegion="polite">
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    sectionTitle: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
    summary: { fontSize: 14, color: colors.textPrimary, marginTop: 8 },
    problem: { fontSize: 14, color: colors.dangerText, marginTop: 4 },
  });
