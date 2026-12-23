/**
 * Repeating meals on the Meals tab (#310), the pure part: the trimmed editor's
 * value and rule, the words, the "which days" prompt, a slot's occurrences, a
 * meal's own repeat (#322 review N1 and N2) and the change a draft makes.
 */
import { describe, expect, it } from 'vitest'
import type { MealSeriesRecord } from './db/rows'
import { modeForButton } from './event-edit-prompt'
import { remadeSkipDates, repeatSeriesId, splitSeriesId, REPEAT_SUBSET_MESSAGE } from './meal-series'
import { MAX_SKIP_DATES } from './db/row-validator'
import { addDays } from './task-schedule'
import {
  addDraftDish,
  customOfRule,
  defaultMealRepeat,
  draftChange,
  draftOf,
  endOfCustom,
  endPastNextProblem,
  firstRepeatDayAfter,
  mealMaxInterval,
  mealOwnRepeat,
  mealRepeatValueProblem,
  MEAL_REPEAT_END_KINDS,
  MEAL_REPEAT_FREQS,
  newDraftDishId,
  occurrencesBySlot,
  ownStopDay,
  removeDraftDish,
  renameDraftDish,
  reorderDraftDishes,
  repeatChangePrompt,
  repeatPhrase,
  repeatSentence,
  repeatsText,
  ruleOfCustom,
  skipDayPrompt,
  slotView,
  stopOwnRepeatPrompt,
  stopRepeatPrompt,
} from './meal-repeat'

// 2027-01-05 is a Tuesday.
const TUE = '2027-01-05'

const series = (over: Partial<MealSeriesRecord> = {}): MealSeriesRecord => ({
  id: 's1',
  household_id: 'h1',
  meal_type: 'dinner',
  title: 'Tacos',
  recipe_id: null,
  first_dish_id: null,
  extra_dishes: [],
  member_ids: [],
  recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU',
  start_date: TUE,
  end_date: null,
  skip_dates: [],
  split_from: null,
  created_at: '2027-01-01T00:00:00.000Z',
  updated_at: '2027-01-01T00:00:00.000Z',
  ...over,
})

describe('the trimmed repeat editor', () => {
  it('offers daily and weekly only, every 1 to 4 weeks, and no count end', () => {
    expect(MEAL_REPEAT_FREQS).toEqual(['DAILY', 'WEEKLY'])
    expect(MEAL_REPEAT_END_KINDS).toEqual(['never', 'until'])
    expect(mealMaxInterval('DAILY')).toBe(1)
    expect(mealMaxInterval('WEEKLY')).toBe(4)
  })

  it('starts a new repeat weekly on the meal day', () => {
    expect(defaultMealRepeat(TUE)).toEqual({ freq: 'WEEKLY', interval: 1, byDay: ['TU'], end: { kind: 'never' } })
  })

  it('builds rules only through buildCustomRule, with the start weekday forced and WKST=SU above one week', () => {
    expect(ruleOfCustom({ freq: 'DAILY', interval: 1, byDay: [], end: { kind: 'never' } }, TUE)).toBe('RRULE:FREQ=DAILY')
    expect(ruleOfCustom({ freq: 'WEEKLY', interval: 1, byDay: ['TH'], end: { kind: 'never' } }, TUE)).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU,TH')
    expect(ruleOfCustom({ freq: 'WEEKLY', interval: 2, byDay: ['TU', 'FR'], end: { kind: 'never' } }, TUE)).toBe(
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,FR;WKST=SU'
    )
    expect(() => ruleOfCustom({ freq: 'WEEKLY', interval: 5, byDay: ['TU'], end: { kind: 'never' } }, TUE)).toThrow(REPEAT_SUBSET_MESSAGE)
  })

  it('refuses another frequency, a count end, an interval out of range and an end before the first day', () => {
    const ok = defaultMealRepeat(TUE)
    expect(mealRepeatValueProblem(ok, TUE)).toBeNull()
    expect(mealRepeatValueProblem({ ...ok, freq: 'MONTHLY' }, TUE)).toBe(REPEAT_SUBSET_MESSAGE)
    expect(mealRepeatValueProblem({ ...ok, end: { kind: 'count', count: 3 } }, TUE)).toBe(REPEAT_SUBSET_MESSAGE)
    expect(mealRepeatValueProblem({ ...ok, interval: 5 }, TUE)).toBe(REPEAT_SUBSET_MESSAGE)
    expect(mealRepeatValueProblem({ ...ok, freq: 'DAILY', interval: 2 }, TUE)).toBe(REPEAT_SUBSET_MESSAGE)
    expect(mealRepeatValueProblem({ ...ok, end: { kind: 'until', date: '2027-01-04' } }, TUE)).toBe('The repeat cannot end before Tuesday 5 January.')
    expect(mealRepeatValueProblem({ ...ok, end: { kind: 'until', date: TUE } }, TUE)).toBeNull()
  })

  it('reads a stored rule back with the end it is given', () => {
    expect(customOfRule('RRULE:FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,SA;WKST=SU', '2027-03-01')).toEqual({
      freq: 'WEEKLY',
      interval: 3,
      byDay: ['TU', 'SA'],
      end: { kind: 'until', date: '2027-03-01' },
    })
    expect(customOfRule('RRULE:FREQ=DAILY', null)).toEqual({ freq: 'DAILY', interval: 1, byDay: [], end: { kind: 'never' } })
    expect(endOfCustom(customOfRule('RRULE:FREQ=DAILY', TUE))).toBe(TUE)
  })
})

describe('words', () => {
  it('summarise a repeat with describeCustomRepeat and say the end through the day label', () => {
    expect(repeatPhrase('RRULE:FREQ=DAILY')).toBe('every day')
    expect(repeatPhrase('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,FR;WKST=SU')).toBe('every 2 weeks on Tue, Fri')
    expect(repeatsText('RRULE:FREQ=WEEKLY;BYDAY=TU', null)).toBe('Repeats every week on Tue')
    expect(repeatsText('RRULE:FREQ=WEEKLY;BYDAY=TU', '2027-02-02')).toBe('Repeats every week on Tue, until Tuesday 2 February')
    expect(repeatSentence('Taco night', 'RRULE:FREQ=WEEKLY;BYDAY=TU')).toBe('Taco night repeats every week on Tue.')
  })

  it('confirm a skip and a stop before they happen', () => {
    expect(skipDayPrompt('Tacos', 'Tuesday 5 January')).toEqual({
      title: 'Skip this day?',
      message: 'Tacos will not be planned on Tuesday 5 January. Its other days stay.',
      confirm: 'Skip this day',
    })
    expect(stopRepeatPrompt('Tacos', 'Tuesday 5 January', false).message).toBe('Tacos will not be planned from Tuesday 5 January on. The days before it stay.')
    expect(stopRepeatPrompt('Tacos', 'Tuesday 5 January', true).message).toBe('Tacos will not be planned on Tuesday 5 January or any day after it.')
    expect(stopOwnRepeatPrompt('Tacos', 'Tuesday 5 January').message).toBe('Tacos will not repeat after Tuesday 5 January. The meal on Tuesday 5 January stays.')
  })
})

describe('"This day only" or "This and future days"', () => {
  it('has the shape of lib/event-edit-prompt.ts, and Cancel means nothing', () => {
    const p = repeatChangePrompt('save', { thisDay: true, firstDay: false })
    expect(p.labels).toEqual(['This day only', 'This and future days'])
    expect(p.cancelIndex).toBe(2)
    expect(p.destructiveIndex).toBeUndefined()
    expect(modeForButton(p, 0)).toBe('this')
    expect(modeForButton(p, 1)).toBe('thisAndFollowing')
    expect(modeForButton(p, 2)).toBeNull()
    expect(modeForButton(p, -1)).toBeNull()
  })

  it('on the first day the second choice changes the whole series; a change to the repeat itself has no "This day only"', () => {
    expect(repeatChangePrompt('save', { thisDay: true, firstDay: true }).labels).toEqual(['This day only', 'All days'])
    const p = repeatChangePrompt('save', { thisDay: false, firstDay: false })
    expect(p.labels).toEqual(['This and future days'])
    expect(modeForButton(p, 0)).toBe('thisAndFollowing')
    expect(p.cancelIndex).toBe(1)
    const r = repeatChangePrompt('remove', { thisDay: true, firstDay: false })
    expect(r).toMatchObject({ title: 'Remove a repeating meal', destructiveIndex: 0 })
  })
})

describe('the grid', () => {
  it('lists each slot\'s occurrences oldest first, without skipped days, each lineage member until the next starts', () => {
    const older = series({ id: 'a', recurrence: 'RRULE:FREQ=DAILY', start_date: '2027-01-04', skip_dates: ['2027-01-06'], created_at: '2026-01-01T00:00:00.000Z' })
    const newer = series({ id: 'b', title: 'Salad', recurrence: 'RRULE:FREQ=DAILY', start_date: '2027-01-04', created_at: '2027-01-01T00:00:00.000Z' })
    const split = series({ id: splitSeriesId('b', '2027-01-07'), split_from: 'b', title: 'Soup', recurrence: 'RRULE:FREQ=DAILY', start_date: '2027-01-07' })
    const slots = occurrencesBySlot([newer, older, split], '2027-01-05', '2027-01-08')
    const ids = (day: string) => (slots.get(`${day}|dinner`) ?? []).map((s) => s.id)
    expect(ids('2027-01-05')).toEqual(['a', 'b'])
    expect(ids('2027-01-06')).toEqual(['b'])
    expect(ids('2027-01-07')).toEqual(['a', split.id])
  })

  it('a slot view lists the meal, then each repeat with the glyph; diet over every dish; the filter row by row', () => {
    const recipes = new Map([['satay', { id: 'satay', title: 'Satay', ingredients: ['2 tbsp peanut butter'], tags: [] }]])
    const settings = { meal_preferences: { dietary_restrictions: ['nut-free'] } }
    const members = [
      { id: 'ann', name: 'Ann' },
      { id: 'bo', name: 'Bo' },
    ]
    const meal = { id: 'm1', title: 'Rice', recipe_id: null, first_dish_id: null, extra_dishes: [], member_ids: ['ann'] }
    const s = series({ title: 'Satay', recipe_id: 'satay', member_ids: ['bo'] })
    const all = slotView({ meal, series: [s], recipesById: recipes, settings, members, selection: [], activeMemberIds: ['ann', 'bo'] })!
    expect(all.dishes.map((d) => [d.title, d.repeat ?? false, d.problem !== null])).toEqual([
      ['Rice', false, false],
      ['Satay', true, true],
    ])
    expect(all.members.map((m) => m.id)).toEqual(['ann', 'bo'])
    expect(all.repeats).toEqual(['Satay repeats every week on Tue.'])
    expect(all.filteredOut).toBe(false)

    const bo = slotView({ meal, series: [s], recipesById: recipes, settings, members, selection: ['bo'], activeMemberIds: ['ann', 'bo'] })!
    expect(bo.dishes.map((d) => d.title)).toEqual(['Satay'])
    const none = slotView({ meal: null, series: [s], recipesById: recipes, settings, members, selection: ['ann'], activeMemberIds: ['ann', 'bo'] })!
    expect(none.filteredOut).toBe(true)
    expect(none.dishes).toEqual([])
    // A row for the whole family means no avatars.
    const family = slotView({ meal: { ...meal, member_ids: [] }, series: [s], recipesById: recipes, settings, members, selection: [], activeMemberIds: ['ann', 'bo'] })!
    expect(family.members).toEqual([])
    expect(slotView({ meal: null, series: [], recipesById: recipes, settings, members, selection: [], activeMemberIds: [] })).toBeNull()
  })
})

describe("a meal's own repeat", () => {
  const meal = { id: 'm1', date: TUE }
  const R = repeatSeriesId('m1')
  const root = series({ id: R, start_date: TUE, skip_dates: [TUE] })

  it('is the derived series while its lineage still shows after the meal day', () => {
    const own = mealOwnRepeat(meal, [root])!
    expect(own.member.id).toBe(R)
    expect(own.nextDate).toBe('2027-01-12')
    expect(own.end).toBeNull()
    // Stopped after the meal day: no repeat any more.
    expect(mealOwnRepeat(meal, [{ ...root, end_date: TUE }])).toBeNull()
    // Some other series is not the meal's.
    expect(mealOwnRepeat(meal, [series()])).toBeNull()
  })

  it('edits the member that shows the next day, which is the root until it is split (N1)', () => {
    const later = series({ id: splitSeriesId(R, '2027-01-12'), split_from: R, start_date: '2027-01-12' })
    expect(mealOwnRepeat(meal, [root, later])!.member.id).toBe(later.id)
  })

  it('ends where an emptied later member starts, whatever end_date says (N2)', () => {
    const cut = '2027-01-26'
    const emptied = series({ id: splitSeriesId(R, cut), split_from: R, start_date: cut, end_date: cut, skip_dates: [cut] })
    const own = mealOwnRepeat(meal, [root, emptied])!
    expect(own.member.end_date).toBeNull()
    expect(own.end).toBe(addDays(cut, -1))
  })
})

describe('a draft of a repeat', () => {
  const s = series({ extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }], member_ids: ['ann'] })

  it('starts from the series, with its effective end (N2)', () => {
    const next = series({ id: 'next', split_from: 's1', start_date: '2027-01-19' })
    const d = draftOf(s, [s, next])
    expect(d.dishes).toEqual([
      { id: 's1', title: 'Tacos', recipe_id: null },
      { id: 'd2', title: 'Rice', recipe_id: null },
    ])
    expect(d.memberIds).toEqual(['ann'])
    expect(d.custom.end).toEqual({ kind: 'until', date: '2027-01-18' })
  })

  it('sends only what changed, never an end left as shown, and strips placeholder ids', () => {
    const d = draftOf(s, [s])
    expect(draftChange(s, [s], d, TUE)).toEqual({ change: {}, empty: true, dishesOnly: false })
    const added = addDraftDish(d, { title: 'Beans', recipe_id: null }, 1)
    expect(added.dishes[2].id).toBe(newDraftDishId(1))
    const dishes = draftChange(s, [s], added, '2027-01-12')
    expect(dishes).toMatchObject({ empty: false, dishesOnly: true })
    expect(dishes.change.dishes).toEqual([
      { id: 's1', title: 'Tacos', recipe_id: null },
      { id: 'd2', title: 'Rice', recipe_id: null },
      { title: 'Beans', recipe_id: null },
    ])
    const more = draftChange(s, [s], { ...d, memberIds: [], custom: { ...d.custom, byDay: ['TU', 'TH'], end: { kind: 'until', date: '2027-02-02' } } }, TUE)
    expect(more).toEqual({
      change: { member_ids: [], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', end_date: '2027-02-02' },
      empty: false,
      dishesOnly: false,
    })
    expect(() => draftChange(s, [s], { ...d, custom: { ...d.custom, interval: 9 } }, TUE)).toThrow(REPEAT_SUBSET_MESSAGE)
  })

  it('renames, reorders and removes dishes, keeping at least one, and stops at 8 dishes', () => {
    const d = draftOf(s, [s])
    expect(renameDraftDish(d, 'd2', 'Brown rice').dishes[1].title).toBe('Brown rice')
    expect(reorderDraftDishes(d, ['d2', 's1']).dishes.map((x) => x.id)).toEqual(['d2', 's1'])
    expect(reorderDraftDishes(d, ['d2'])).toBe(d)
    const one = removeDraftDish(d, 'd2')
    expect(one.dishes.map((x) => x.id)).toEqual(['s1'])
    expect(removeDraftDish(one, 's1')).toBe(one)
    let full = d
    for (let i = 0; i < 6; i++) full = addDraftDish(full, { title: `Side ${i}` }, i)
    expect(full.dishes).toHaveLength(8)
    expect(() => addDraftDish(full, { title: 'One more' }, 9)).toThrow(/at most 8 dishes/)
  })
})

describe('the #329 review fixes', () => {
  const R = repeatSeriesId('m1')

  it('a meal\'s own repeat has to show at least once: an end before its first shown day is refused (F3)', () => {
    const weekly = defaultMealRepeat(TUE)
    expect(firstRepeatDayAfter(weekly, TUE, TUE)).toBe('2027-01-12')
    expect(firstRepeatDayAfter({ ...weekly, freq: 'DAILY', byDay: [] }, TUE, TUE)).toBe('2027-01-06')
    expect(firstRepeatDayAfter({ ...weekly, interval: 3 }, TUE, TUE)).toBe('2027-01-26')
    // A later member starts on a shown day of its own.
    expect(firstRepeatDayAfter(weekly, '2027-01-19', TUE)).toBe('2027-01-19')
    expect(firstRepeatDayAfter({ ...weekly, interval: 9 }, TUE, TUE)).toBeNull()
    // Skipped days are not shown days (round 2, N4).
    expect(firstRepeatDayAfter(weekly, TUE, TUE, [TUE, '2027-01-12', '2027-01-19'])).toBe('2027-01-26')
    expect(mealRepeatValueProblem({ ...weekly, end: { kind: 'until', date: TUE } }, TUE, '2027-01-12')).toBe(
      'End on Tuesday 12 January or later, so the meal repeats at least once.'
    )
    expect(mealRepeatValueProblem({ ...weekly, end: { kind: 'until', date: '2027-01-12' } }, TUE, '2027-01-12')).toBeNull()
  })

  it('an end raised past a later member is refused, since that member already ends it (F6)', () => {
    const root = series({ id: R, skip_dates: [TUE] })
    const later = series({ id: splitSeriesId(R, '2027-01-26'), split_from: R, start_date: '2027-01-26' })
    const msg = 'This repeat ends on Monday 25 January, where a later change to it starts, so it cannot end later. Pick that day or an earlier one.'
    expect(endPastNextProblem(root, [root, later], null)).toBe(msg)
    expect(endPastNextProblem(root, [root, later], '2027-01-26')).toBe(msg)
    expect(endPastNextProblem(root, [root, later], '2027-01-25')).toBeNull()
    expect(endPastNextProblem(later, [root, later], null)).toBeNull()
    // After a stop the later member is emptied: the message says the repeat was stopped (round 2, N5).
    const stopped = { ...later, end_date: '2027-01-26', skip_dates: ['2027-01-26'] }
    expect(endPastNextProblem(root, [root, stopped], null)).toBe('This repeat was stopped from Tuesday 26 January, so it cannot end later than Monday 25 January.')
    const d = draftOf(root, [root, later])
    expect(() => draftChange(root, [root, later], { ...d, custom: { ...d.custom, end: { kind: 'never' } } }, '2027-01-12')).toThrow(msg)
    expect(draftChange(root, [root, later], { ...d, custom: { ...d.custom, end: { kind: 'until', date: '2027-01-19' } } }, '2027-01-12').change).toEqual({
      end_date: '2027-01-19',
    })
  })

  it('a meal\'s own Stop starts the day after the meal, or today for an older meal, and says so (F5)', () => {
    expect(ownStopDay(TUE, '2027-01-01')).toBe('2027-01-06')
    expect(ownStopDay(TUE, '2027-03-02')).toBe('2027-03-02')
    expect(stopOwnRepeatPrompt('Tacos', 'Tuesday 5 January', 'Tuesday 2 March').message).toBe(
      'Tacos will not repeat from Tuesday 2 March on. The days before it, and the meal on Tuesday 5 January, stay.'
    )
  })

  it('a rewrite keeps the old skips and the days with a meal, on the new rule, capped keeping the meal day and the newest (F1)', () => {
    const rule = 'RRULE:FREQ=WEEKLY;BYDAY=TU'
    const old = series({ id: R, skip_dates: [TUE, '2027-01-12'], end_date: '2027-01-12' })
    const emptied = series({ id: splitSeriesId(R, '2027-01-19'), split_from: R, start_date: '2027-01-19', end_date: '2027-01-19', skip_dates: ['2027-01-19'] })
    expect(remadeSkipDates(TUE, rule, [old, emptied])).toEqual([TUE, '2027-01-12'])
    // A meal on the emptied member's first day keeps it skipped; a meal off the rule does not matter.
    expect(remadeSkipDates(TUE, rule, [old, emptied], ['2027-01-19', '2027-01-20'])).toEqual([TUE, '2027-01-12', '2027-01-19'])
    expect(remadeSkipDates(TUE, rule, [])).toEqual([TUE])
    const many = Array.from({ length: MAX_SKIP_DATES + 20 }, (_, i) => addDays(TUE, 7 * (i + 1)))
    const capped = remadeSkipDates(TUE, rule, [series({ id: R, skip_dates: [TUE] })], many)
    expect(capped).toHaveLength(MAX_SKIP_DATES)
    expect(capped[0]).toBe(TUE)
    expect(capped[capped.length - 1]).toBe(many[many.length - 1])
  })
})
