import React, { useMemo, useState } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme';
import { DateChipStrip } from '../ui/DateChipStrip';
import { TimeSelect } from '../ui/TimeSelect';
import { formatChipDate } from '../../lib/date-chips';
import { WEEKDAY_CODES, WEEKDAY_NAMES } from '../../lib/event-repeat';
import { calendarWeekStart, orderedWeekdays } from '../../lib/calendar-display';
import { useCalendarDisplay } from '../../hooks/useCalendarDisplay';
import { TIME_BLOCKS, TIME_BLOCK_LABELS } from '../../lib/time-blocks';
import {
  MAX_EVERY_DAYS,
  MIN_EVERY_DAYS,
  repeatChoicesFor,
  scheduleNote,
  toggleWeekday,
  weeklyOn,
  withType,
  type ScheduleForm,
  type TaskType,
} from '../../lib/task-form-schedule';

interface Props {
  form: ScheduleForm;
  onChange: (next: ScheduleForm) => void;
  /** The household's today, 'YYYY-MM-DD'. */
  today: string;
}

const TYPES: readonly { value: TaskType; label: string; hint: string }[] = [
  { value: 'chore', label: 'Chore', hint: 'Shows whenever it is due' },
  { value: 'routine', label: 'Routine', hint: 'Shows only in its part of the day' },
];

/** Default time offered when a due time is first added. */
const DEFAULT_DUE_TIME = '17:00';

/**
 * The task form's type, time of day, date, time and repeat (issues #245,
 * #246). The state and the columns it saves are lib/task-form-schedule.ts;
 * this only draws it. Every control is at least MIN_TAP_TARGET and names its
 * state to VoiceOver.
 */
export function TaskScheduleFields({ form, onChange, today }: Props) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [timeOpen, setTimeOpen] = useState(false);
  // The day chips stand in the order of the week; what is saved stays in the order of the rule.
  const weekStart = calendarWeekStart(useCalendarDisplay().weekStart);
  const set = (patch: Partial<ScheduleForm>) => onChange({ ...form, ...patch });
  const routine = form.type === 'routine';
  const repeating = form.repeat !== 'none';
  const note = scheduleNote(form, today);

  const chip = (
    key: string,
    label: string,
    selected: boolean,
    onPress: () => void,
    a11y: { label?: string; hint?: string; role?: 'radio' | 'checkbox' } = {}
  ) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, selected && { backgroundColor: accent, borderColor: accent }]}
      onPress={onPress}
      accessibilityRole={a11y.role ?? 'radio'}
      accessibilityLabel={a11y.label ?? label}
      accessibilityHint={a11y.hint}
      accessibilityState={a11y.role === 'checkbox' ? { checked: selected } : { selected }}
    >
      <Text style={[styles.chipText, selected && { color: colors.textOnAccent, fontWeight: '600' }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View>
      <Text style={styles.label}>Type</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Task type">
        {TYPES.map((t) =>
          chip(`type-${t.value}`, t.label, form.type === t.value, () => onChange(withType(form, t.value)), {
            label: `Type: ${t.label}`,
            hint: t.hint,
          })
        )}
      </View>

      {routine && (
        <>
          <Text style={styles.label}>Time of day</Text>
          <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Time of day">
            {TIME_BLOCKS.map((b) =>
              chip(`block-${b}`, TIME_BLOCK_LABELS[b], form.block === b, () => set({ block: b }), {
                label: `Time of day: ${TIME_BLOCK_LABELS[b]}`,
              })
            )}
          </View>
        </>
      )}

      <Text style={styles.label}>{repeating ? 'Starts' : 'Due date'}</Text>
      <View style={styles.row}>
        {chip('date-none', 'No date', form.dueDate === '', () => set({ dueDate: '' }), {
          label: repeating ? 'No start date' : 'No due date',
          hint: repeating ? undefined : 'Shows every day',
        })}
        {form.dueDate !== '' && (
          <Text style={styles.value} accessibilityLabel={`${repeating ? 'Starts' : 'Due'} ${formatChipDate(form.dueDate)}`}>
            {formatChipDate(form.dueDate)}
          </Text>
        )}
      </View>
      <DateChipStrip anchor={today} count={120} value={form.dueDate} onChange={(dueDate) => set({ dueDate })} />

      {!routine && (
        <>
          <Text style={styles.label}>Due time</Text>
          <View style={styles.row}>
            {chip('time-none', 'No time', form.dueTime === '', () => {
              set({ dueTime: '' });
              setTimeOpen(false);
            }, { label: 'No due time' })}
            {chip('time-set', 'At a time', form.dueTime !== '', () => {
              if (form.dueTime === '') set({ dueTime: DEFAULT_DUE_TIME });
              setTimeOpen(true);
            }, { label: 'Due at a time' })}
          </View>
          {form.dueTime !== '' && (
            <TimeSelect
              label="Due at"
              value={form.dueTime}
              onChange={(dueTime) => {
                set({ dueTime });
                setTimeOpen(false);
              }}
              open={timeOpen}
              onToggle={() => setTimeOpen((o) => !o)}
            />
          )}
        </>
      )}

      <Text style={styles.label}>Repeat</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Repeat">
        {repeatChoicesFor(form).map((c) =>
          chip(`repeat-${c.value}`, c.label, form.repeat === c.value, () => set({ repeat: c.value }), {
            label: `Repeat: ${c.label}`,
          })
        )}
      </View>

      {form.repeat === 'weekly' && (
        <Text style={styles.hint}>Every week on {WEEKDAY_NAMES[weeklyOn(form, today)].long}.</Text>
      )}
      {note && <Text style={styles.hint}>{note}</Text>}

      {form.repeat === 'weekdays' && (
        <View style={[styles.row, styles.spaced]} accessibilityLabel="Days">
          {orderedWeekdays(weekStart).map((weekday) => WEEKDAY_CODES[weekday]).map((code) =>
            chip(
              `day-${code}`,
              WEEKDAY_NAMES[code].short,
              form.weekdays.includes(code),
              () => set({ weekdays: toggleWeekday(form.weekdays, code) }),
              { label: WEEKDAY_NAMES[code].long, role: 'checkbox' }
            )
          )}
        </View>
      )}

      {form.repeat === 'after' && (
        <View style={[styles.stepper, styles.spaced]}>
          <TouchableOpacity
            style={styles.stepperButton}
            onPress={() => set({ everyDays: Math.max(MIN_EVERY_DAYS, form.everyDays - 1) })}
            disabled={form.everyDays <= MIN_EVERY_DAYS}
            accessibilityRole="button"
            accessibilityLabel="Fewer days"
            accessibilityState={{ disabled: form.everyDays <= MIN_EVERY_DAYS }}
          >
            <Ionicons name="remove" size={22} color={form.everyDays <= MIN_EVERY_DAYS ? colors.textDisabled : accent} />
          </TouchableOpacity>
          <Text style={styles.value} accessibilityRole="text" accessibilityLabel={`Repeats ${form.everyDays} ${form.everyDays === 1 ? 'day' : 'days'} after it is done`}>
            {form.everyDays === 1 ? 'Every day after done' : `Every ${form.everyDays} days after done`}
          </Text>
          <TouchableOpacity
            style={styles.stepperButton}
            onPress={() => set({ everyDays: Math.min(MAX_EVERY_DAYS, form.everyDays + 1) })}
            disabled={form.everyDays >= MAX_EVERY_DAYS}
            accessibilityRole="button"
            accessibilityLabel="More days"
            accessibilityState={{ disabled: form.everyDays >= MAX_EVERY_DAYS }}
          >
            <Ionicons name="add" size={22} color={form.everyDays >= MAX_EVERY_DAYS ? colors.textDisabled : accent} />
          </TouchableOpacity>
        </View>
      )}

      {repeating && (
        <>
          <Text style={styles.label}>Ends</Text>
          <View style={styles.row}>
            {chip('end-none', 'Never', form.endDate === '', () => set({ endDate: '' }), { label: 'Never ends' })}
            {form.endDate !== '' && (
              <Text style={styles.value} accessibilityLabel={`Ends ${formatChipDate(form.endDate)}`}>
                {formatChipDate(form.endDate)}
              </Text>
            )}
          </View>
          <DateChipStrip anchor={form.dueDate || today} count={366} value={form.endDate} onChange={(endDate) => set({ endDate })} />
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    label: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
      marginBottom: 6,
      marginTop: 16,
    },
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 8,
    },
    spaced: { marginTop: 8 },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      justifyContent: 'center',
      alignItems: 'center',
    },
    chipText: {
      fontSize: 14,
      color: colors.textPrimary,
    },
    value: {
      fontSize: 15,
      color: colors.textPrimary,
    },
    hint: {
      fontSize: 13,
      color: colors.textSecondary,
      marginTop: 6,
    },
    stepper: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
    },
    stepperButton: {
      width: MIN_TAP_TARGET,
      height: MIN_TAP_TARGET,
      borderRadius: MIN_TAP_TARGET / 2,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
  });
