import React from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { DateChipStrip } from '../ui/DateChipStrip'
import { MIN_TAP_TARGET, useAppTheme } from '../../theme'
import {
  MAX_COUNT,
  MAX_INTERVAL,
  MIN_COUNT,
  MIN_INTERVAL,
  REPEAT_FREQS,
  WEEKDAY_CODES,
  WEEKDAY_NAMES,
  formatRepeatDate,
  repeatNote,
  weekdayOf,
  type CustomRepeat,
  type RepeatEnd,
  type RepeatFreq,
  type WeekdayCode,
} from '../../lib/event-repeat'
import { calendarWeekStart, orderedWeekdays } from '../../lib/calendar-display'
import { useCalendarDisplay } from '../../hooks/useCalendarDisplay'

interface CustomRepeatEditorProps {
  value: CustomRepeat
  /** The event's start date 'YYYY-MM-DD': the weekly default day, and where the end date strip begins. */
  startDate: string
  onChange: (next: CustomRepeat) => void
  /**
   * True when editing an event of an existing series: a number of times then
   * counts from the edited event ("this and following"), so say so.
   */
  editingSeries?: boolean
  /** The frequencies offered (default all four). A meal offers Daily and Weekly only (lib/meal-repeat.ts). */
  freqs?: readonly RepeatFreq[]
  /** The largest interval of a frequency (default 99). At 1 the interval stepper is not shown. */
  maxInterval?: (freq: RepeatFreq) => number
  /** The end kinds offered (default never, on a date, after a number of times). */
  endKinds?: readonly RepeatEnd['kind'][]
  /**
   * A weekday that is always selected and cannot be cleared: the start date's,
   * for a repeat that must start on an occurrence (a meal, spec 5.3).
   */
  lockedDay?: WeekdayCode
  /** The date "On date" starts from (default the start date). A meal's own repeat starts it on its first shown day. */
  defaultEndDate?: string
}

const FREQ_LABEL: Record<RepeatFreq, { name: string; unit: [string, string] }> = {
  DAILY: { name: 'Daily', unit: ['day', 'days'] },
  WEEKLY: { name: 'Weekly', unit: ['week', 'weeks'] },
  MONTHLY: { name: 'Monthly', unit: ['month', 'months'] },
  YEARLY: { name: 'Yearly', unit: ['year', 'years'] },
}

/** Days of end dates offered after the start: a little over 2 years (the strip default is 60). */
const END_DATE_DAYS = 800

const END_KINDS = [
  { kind: 'never', label: 'Never' },
  { kind: 'until', label: 'On date' },
  { kind: 'count', label: 'After' },
] as const

/**
 * Custom repeat: every N days / weeks / months / years, weekdays, and an end.
 * Trimmed by props for a meal (docs/specs/meal-planner-depth.md 10.2): fewer
 * frequencies, a smaller interval, no count end, and a locked start weekday.
 */
export function CustomRepeatEditor({
  value,
  startDate,
  onChange,
  editingSeries,
  freqs = REPEAT_FREQS,
  maxInterval,
  endKinds,
  lockedDay,
  defaultEndDate,
}: CustomRepeatEditorProps) {
  const { accent, colors } = useAppTheme()
  // The chips stand in the order of the week; what is saved stays in the order of the rule.
  const weekStart = calendarWeekStart(useCalendarDisplay().weekStart)
  const startDay = weekdayOf(startDate)
  // An empty weekday list means the start date's weekday; show it selected. A locked day is always shown selected.
  const listed: WeekdayCode[] = value.byDay.length > 0 ? value.byDay : [startDay]
  const shownDays: WeekdayCode[] = lockedDay && !listed.includes(lockedDay) ? [...listed, lockedDay] : listed
  const note = repeatNote(value, startDate)
  const maxFor = (f: RepeatFreq) => (maxInterval ? Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, maxInterval(f))) : MAX_INTERVAL)
  const intervalMax = maxFor(value.freq)
  const ends = END_KINDS.filter((e) => !endKinds || endKinds.includes(e.kind))

  const chip = (selected: boolean) => [
    styles.chip,
    { backgroundColor: selected ? accent : colors.surfaceSecondary },
  ]
  const chipText = (selected: boolean) => [
    styles.chipText,
    { color: selected ? colors.textOnAccent : colors.textSecondary },
    selected && styles.chipTextActive,
  ]

  const toggleDay = (code: WeekdayCode) => {
    if (code === lockedDay) return // the start weekday always stays
    const has = shownDays.includes(code)
    if (has && shownDays.length === 1) return // keep at least one weekday
    const next = has ? shownDays.filter((c) => c !== code) : [...shownDays, code]
    onChange({ ...value, byDay: next })
  }

  const unit = FREQ_LABEL[value.freq].unit
  const stepper = (
    label: string,
    n: number,
    min: number,
    max: number,
    set: (n: number) => void,
    spoken: string
  ) => (
    <View style={styles.stepper} accessible accessibilityRole="adjustable" accessibilityLabel={label}
      accessibilityValue={{ min, max, now: n, text: spoken }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') set(Math.min(max, n + 1))
        else if (e.nativeEvent.actionName === 'decrement') set(Math.max(min, n - 1))
      }}
    >
      <TouchableOpacity
        style={[styles.stepButton, { backgroundColor: colors.surfaceSecondary }]}
        onPress={() => set(Math.max(min, n - 1))}
        disabled={n <= min}
        accessibilityRole="button"
        accessibilityLabel={`Decrease ${label}`}
        accessibilityState={{ disabled: n <= min }}
        importantForAccessibility="no"
      >
        <Text style={[styles.stepGlyph, { color: n <= min ? colors.textTertiary : colors.textPrimary }]}>-</Text>
      </TouchableOpacity>
      <Text style={[styles.stepValue, { color: colors.textPrimary }]}>{n}</Text>
      <TouchableOpacity
        style={[styles.stepButton, { backgroundColor: colors.surfaceSecondary }]}
        onPress={() => set(Math.min(max, n + 1))}
        disabled={n >= max}
        accessibilityRole="button"
        accessibilityLabel={`Increase ${label}`}
        accessibilityState={{ disabled: n >= max }}
        importantForAccessibility="no"
      >
        <Text style={[styles.stepGlyph, { color: n >= max ? colors.textTertiary : colors.textPrimary }]}>+</Text>
      </TouchableOpacity>
    </View>
  )

  return (
    <View style={[styles.box, { borderColor: colors.border }]}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>Frequency</Text>
      <View style={styles.row}>
        {freqs.map((f) => {
          const selected = value.freq === f
          return (
            <TouchableOpacity
              key={f}
              style={chip(selected)}
              onPress={() =>
                onChange({ ...value, freq: f, interval: Math.min(value.interval, maxFor(f)), byDay: f === 'WEEKLY' ? value.byDay : [] })
              }
              accessibilityRole="button"
              accessibilityLabel={`Repeat ${FREQ_LABEL[f].name.toLowerCase()}`}
              accessibilityState={{ selected }}
            >
              <Text style={chipText(selected)}>{FREQ_LABEL[f].name}</Text>
            </TouchableOpacity>
          )
        })}
      </View>

      {intervalMax > MIN_INTERVAL ? (
        <>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            {`Every ${value.interval === 1 ? unit[0] : `${value.interval} ${unit[1]}`}`}
          </Text>
          {stepper(
            `Repeat interval in ${unit[1]}`,
            value.interval,
            MIN_INTERVAL,
            intervalMax,
            (interval) => onChange({ ...value, interval }),
            `Every ${value.interval === 1 ? unit[0] : `${value.interval} ${unit[1]}`}`
          )}
        </>
      ) : null}

      {value.freq === 'WEEKLY' ? (
        <>
          <Text style={[styles.label, { color: colors.textPrimary }]}>On</Text>
          <View style={styles.row}>
            {orderedWeekdays(weekStart).map((weekday) => WEEKDAY_CODES[weekday]).map((code) => {
              const selected = shownDays.includes(code)
              const locked = code === lockedDay
              return (
                <TouchableOpacity
                  key={code}
                  style={[chip(selected), styles.dayChip]}
                  onPress={() => toggleDay(code)}
                  accessibilityRole="checkbox"
                  accessibilityLabel={WEEKDAY_NAMES[code].long}
                  accessibilityHint={locked ? 'The first day always stays' : undefined}
                  accessibilityState={locked ? { checked: true, disabled: true } : { checked: selected }}
                >
                  <Text style={chipText(selected)}>{WEEKDAY_NAMES[code].short}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </>
      ) : null}

      <Text style={[styles.label, { color: colors.textPrimary }]}>Ends</Text>
      <View style={styles.row}>
        {ends.map((e) => {
          const selected = value.end.kind === e.kind
          return (
            <TouchableOpacity
              key={e.kind}
              style={chip(selected)}
              onPress={() => {
                if (selected) return
                if (e.kind === 'never') onChange({ ...value, end: { kind: 'never' } })
                else if (e.kind === 'until') onChange({ ...value, end: { kind: 'until', date: defaultEndDate ?? startDate } })
                else onChange({ ...value, end: { kind: 'count', count: 10 } })
              }}
              accessibilityRole="button"
              accessibilityLabel={
                e.kind === 'never' ? 'Never ends' : e.kind === 'until' ? 'Ends on a date' : 'Ends after a number of times'
              }
              accessibilityState={{ selected }}
            >
              <Text style={chipText(selected)}>{e.label}</Text>
            </TouchableOpacity>
          )
        })}
      </View>
      {value.end.kind === 'until' ? (
        <>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {`Last repeat on ${formatRepeatDate(value.end.date)}`}
          </Text>
          <DateChipStrip
            anchor={startDate}
            count={END_DATE_DAYS}
            value={value.end.date}
            onChange={(date) => onChange({ ...value, end: { kind: 'until', date } })}
          />
        </>
      ) : null}
      {value.end.kind === 'count' ? (
        <>
          {stepper(
            'Number of times',
            value.end.count,
            MIN_COUNT,
            MAX_COUNT,
            (count) => onChange({ ...value, end: { kind: 'count', count } }),
            value.end.count === 1 ? '1 time' : `${value.end.count} times`
          )}
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {value.end.count === 1 ? '1 time' : `${value.end.count} times`}
            {editingSeries ? '. Counts from this event' : ''}
          </Text>
        </>
      ) : null}
      {note ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{note}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { marginTop: 8, borderWidth: 1, borderRadius: 8, padding: 12 },
  label: { fontSize: 13, fontWeight: '600', marginTop: 8, marginBottom: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayChip: { minWidth: MIN_TAP_TARGET, paddingHorizontal: 8 },
  chipText: { fontSize: 14, fontWeight: '500' },
  chipTextActive: { fontWeight: '600' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepButton: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    borderRadius: MIN_TAP_TARGET / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepGlyph: { fontSize: 22, fontWeight: '600' },
  stepValue: { fontSize: 17, fontWeight: '600', minWidth: 40, textAlign: 'center' },
  hint: { fontSize: 13, marginTop: 8 },
})
