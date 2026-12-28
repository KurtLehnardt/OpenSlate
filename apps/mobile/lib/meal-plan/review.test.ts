import { describe, expect, it } from 'vitest'
import { createParseCache, PLANNER_VERSION, type MealPlan, type PlannerRecipe } from '@skylite/shared'
import type { ApplySummary } from './apply'
import { perfBudget, timeBest } from '../testing/perf-budget'
import {
  ACTION_LABELS,
  PLAN_DEBOUNCE_MS,
  debounceDelay,
  isPastDate,
  planStart,
  weekHasPast,
  actionA11yLabel,
  rowA11ySummary,
  assemblePlan,
  buildApplyOptions,
  buildRows,
  constraintsOf,
  dayLabel,
  excludedLines,
  fixedMeals,
  formatSummary,
  groupRows,
  hasProposals,
  initialOptions,
  initialState,
  keepRowWords,
  keptRows,
  lostNotice,
  planKey,
  planWeek,
  reviewReducer,
  rowWordsSteps,
  shoppingPreview,
  shortfallText,
  slotKey,
  slotRefs,
  weekEnd,
  type ExistingMeal,
  type ReviewData,
  type ReviewState,
} from './review'

const START = '2026-12-07' // a Monday
const recipe = (id: string, title: string, ingredients: string[], tags: string[] = []): PlannerRecipe => ({ id, title, ingredients, tags })
const RECIPES: PlannerRecipe[] = [
  recipe('pasta', 'Pasta', ['2 cups flour', '3 eggs']),
  recipe('stew', 'Stew', ['1 lb beef', '1 cup flour']),
  recipe('salad', 'Salad', ['1 head lettuce', 'For the dressing:', '!!!']),
  recipe('curry', 'Curry', ['1 can coconut milk', '2 cups rice']),
  recipe('tacos', 'Tacos', ['8 tortillas', '1 lb beef']),
  recipe('soup', 'Soup', ['4 cups stock', '2 carrots']),
  recipe('peanut', 'Peanut noodles', ['1 tbsp peanut butter', '8 oz noodles']),
  recipe('veg', 'Veggie bowl', ['1 cup rice', '1 zucchini'], ['vegetarian']),
]

function data(existing: Record<string, ExistingMeal> = {}, extra: Partial<ReviewData> = {}): ReviewData {
  return {
    recipes: RECIPES,
    pantry: [],
    staples: [],
    existing: new Map(Object.entries(existing)),
    householdSize: 2,
    parseCache: createParseCache(),
    ...extra,
  }
}

const fresh = (patch: Partial<ReviewState['options']> = {}): ReviewState => initialState({ ...initialOptions(START, 'groc'), ...patch })

/** Initial state with the first full plan in it, as the sheet does. */
function planned(d: ReviewData, patch: Partial<ReviewState['options']> = {}): ReviewState {
  const state = fresh(patch)
  return reviewReducer(state, { type: 'planned', plan: planWeek(state, d) })
}

const k = (date: string, slot = 'dinner') => slotKey(date, slot)
const MON = k('2026-12-07')
const TUE = k('2026-12-08')
const WED = k('2026-12-09')

describe('labels and slots', () => {
  it('labels days from the date alone', () => {
    expect(dayLabel('2026-12-08')).toBe('Tue 8')
    expect(dayLabel('2026-12-13')).toBe('Sun 13')
    expect(dayLabel('nonsense')).toBe('nonsense')
  })

  it('lists seven days of the chosen slots in date then meal order', () => {
    const refs = slotRefs({ startDate: START, slots: ['dinner', 'breakfast'] })
    expect(refs).toHaveLength(14)
    expect(refs.slice(0, 3)).toEqual([
      { date: '2026-12-07', slot: 'breakfast' },
      { date: '2026-12-07', slot: 'dinner' },
      { date: '2026-12-08', slot: 'breakfast' },
    ])
    expect(weekEnd(START)).toBe('2026-12-13')
  })

  it('plans dinner by default', () => {
    expect(fresh().options.slots).toEqual(['dinner'])
  })
})

describe('planning a week', () => {
  it('fills every dinner of the week and shows reasons', () => {
    const d = data({}, { history: new Map() })
    const s = planned(d)
    const rows = buildRows(s, d)
    expect(rows).toHaveLength(7)
    expect(rows.every((r) => r.status === 'proposal' && r.title)).toBe(true)
    expect(rows[0].reasons.length).toBeGreaterThan(0)
    expect(rows[0].actions).toEqual(['lock', 'swap', 'skip'])
    expect(s.busy).toBe(false)
  })

  it('is deterministic for a seed and Shuffle gives another plan', () => {
    const d = data()
    const a = planWeek(fresh(), d).slots.map((x) => x.recipeId)
    expect(planWeek(fresh(), d).slots.map((x) => x.recipeId)).toEqual(a)
    const shuffled = reviewReducer(fresh(), { type: 'shuffle' })
    expect(shuffled.seed).toBe(2)
    expect(shuffled.busy).toBe(true)
    const b = planWeek(shuffled, d).slots.map((x) => x.recipeId)
    expect(b).not.toEqual(a)
  })

  it('honors diet and excluded ingredients', () => {
    const d = data()
    const vegOnly = planWeek(fresh({ diet: ['vegetarian'] }), d)
    expect(new Set(vegOnly.slots.map((s) => s.recipeId).filter(Boolean))).toEqual(new Set(['veg']))
    const noPeanut = planWeek(fresh({ excludeIngredients: ['peanut'] }), d)
    expect(noPeanut.slots.some((s) => s.recipeId === 'peanut')).toBe(false)
    expect(noPeanut.excluded.map((e) => e.recipeId)).toContain('peanut')
    const left = excludedLines(noPeanut, RECIPES)
    expect(left.lines[0]).toMatch(/^Peanut noodles: /)
  })

  it('caps the left-out lines', () => {
    const plan = planWeek(fresh({ excludeIngredients: ['beef', 'flour', 'rice', 'peanut', 'lettuce', 'carrot'] }), data())
    const { lines, more } = excludedLines(plan, RECIPES, 2)
    expect(lines).toHaveLength(2)
    expect(more).toBe(plan.excluded.length - 2)
  })

  it('plans a 100 recipe pantry week quickly with a warm cache', () => {
    const many = Array.from({ length: 100 }, (_, i) => recipe(`r${i}`, `Recipe ${i}`, [`${i + 1} cups flour`, 'salt', `item${i % 17}`, 'onion']))
    const d = data({}, { recipes: many })
    const s = fresh({ slots: ['breakfast', 'lunch', 'dinner'] })
    planWeek(s, d) // cold: parses
    const shuffled = reviewReducer(s, { type: 'shuffle' })
    expect(timeBest(() => planWeek(shuffled, d)).ms).toBeLessThan(perfBudget(300))
  })
})

describe('existing meals', () => {
  const existing = { [TUE]: { id: 'm1', recipeId: 'stew', title: 'Stew' }, [WED]: { id: 'm2', recipeId: null, title: 'Leftovers' } }

  it('are locked by default and never planned over', () => {
    const d = data(existing)
    const s = planned(d)
    const rows = buildRows(s, d)
    const tue = rows.find((r) => r.key === TUE)!
    expect(tue).toMatchObject({ status: 'kept', title: 'Stew', locked: true, actions: ['replace'] })
    expect(rows.find((r) => r.key === WED)).toMatchObject({ status: 'kept', title: 'Leftovers' })
    expect(fixedMeals(s, d).map((m) => `${m.date}:${m.recipeId}`).sort()).toEqual(['2026-12-08:stew', '2026-12-09:null'])
    // stew is not proposed on the days around the kept one (repeat window), others are filled
    expect(rows.filter((r) => r.status === 'proposal')).toHaveLength(5)
  })

  it('opening one lets the plan replace it and passes it in replace', () => {
    const d = data(existing)
    let s = planned(d)
    s = reviewReducer(s, { type: 'toggleOpen', key: TUE })
    expect(s.busy).toBe(true)
    s = reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    const row = buildRows(s, d).find((r) => r.key === TUE)!
    expect(row.status).toBe('replacing')
    expect(row.replacesTitle === 'Stew' || row.title === 'Stew').toBe(true)
    expect(row.actions).toContain('keep')
    const plan = assemblePlan(s, d)!
    const opts = buildApplyOptions(s, plan, d)
    expect(opts.replace).toEqual([{ date: '2026-12-08', slot: 'dinner' }])
    // the kept custom meal stays locked in the assembled plan
    expect(plan.slots.find((x) => slotKey(x.date, x.slot) === WED)).toMatchObject({ source: 'locked', recipeId: null })
  })

  it('does not pass replace when nothing was opened', () => {
    const d = data(existing)
    const s = planned(d)
    expect(buildApplyOptions(s, assemblePlan(s, d)!, d).replace).toBeUndefined()
  })
})

describe('lock, skip and the reducer', () => {
  it('lock pins a proposal, it survives Shuffle and is still applied', () => {
    const d = data()
    let s = planned(d)
    const before = s.plan!.slots.find((x) => slotKey(x.date, x.slot) === MON)!.recipeId
    s = reviewReducer(s, { type: 'toggleLock', key: MON })
    // Lock stays one button; Swap and Leave empty stay visible but disabled while locked.
    expect(buildRows(s, d)[0]).toMatchObject({ locked: true, actions: ['lock', 'swap', 'skip'], disabled: ['swap', 'skip'] })
    s = reviewReducer(s, { type: 'shuffle' })
    s = reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    const entry = s.plan!.slots.find((x) => slotKey(x.date, x.slot) === MON)!
    expect(entry.recipeId).toBe(before)
    expect(entry.source).toBe('planned')
    expect(assemblePlan(s, d)!.slots[0].source).toBe('planned')
    s = reviewReducer(s, { type: 'toggleLock', key: MON })
    expect(s.pinned).toEqual({})
  })

  it('cannot lock an empty slot', () => {
    const d = data({}, { recipes: [] })
    const s = planned(d)
    expect(buildRows(s, d)[0].status).toBe('empty')
    expect(reviewReducer(s, { type: 'toggleLock', key: MON }).pinned).toEqual({})
  })

  it('skip leaves a slot empty and out of the applied plan', () => {
    const d = data()
    let s = planned(d)
    s = reviewReducer(s, { type: 'toggleSkip', key: TUE })
    s = reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    const row = buildRows(s, d).find((r) => r.key === TUE)!
    expect(row).toMatchObject({ status: 'skipped', title: null, actions: ['unskip'] })
    expect(assemblePlan(s, d)!.slots.find((x) => slotKey(x.date, x.slot) === TUE)).toMatchObject({ source: 'empty', recipeId: null })
    s = reviewReducer(s, { type: 'toggleSkip', key: TUE })
    expect(s.skipped).toEqual({})
  })

  it('changing the week, slots, diet or exclusions resets decisions; other options do not', () => {
    const d = data()
    let s = planned(d)
    s = reviewReducer(s, { type: 'toggleLock', key: MON })
    const toggledCalendar = reviewReducer(s, { type: 'options', patch: { calendar: false, includeExisting: true } })
    expect(toggledCalendar.pinned).toEqual({ [MON]: true })
    expect(toggledCalendar.busy).toBe(false)
    for (const patch of [{ startDate: '2026-12-14' }, { slots: ['lunch' as const] }, { diet: ['vegan'] }, { excludeIngredients: ['egg'] }]) {
      const next = reviewReducer(s, { type: 'options', patch })
      expect(next.pinned).toEqual({})
      expect(next.busy).toBe(true)
    }
  })

  it('planKey changes with the seed, opened meals and data but not with a pin or a toggle', () => {
    const d = data()
    const s = planned(d)
    const key = planKey(s, d)
    expect(planKey(reviewReducer(s, { type: 'toggleLock', key: MON }), d)).toBe(key)
    expect(planKey(reviewReducer(s, { type: 'options', patch: { calendar: false } }), d)).toBe(key)
    expect(planKey(reviewReducer(s, { type: 'shuffle' }), d)).not.toBe(key)
    expect(planKey(s, data({ [TUE]: { id: 'x', recipeId: 'stew', title: 'Stew' } }))).not.toBe(key)
    expect(planKey(s, data({}, { recipes: RECIPES.slice(1) }))).not.toBe(key)
    // The same recipes read again are the same plan; one edited line is not.
    expect(planKey(s, data({}, { recipes: RECIPES.map((r) => ({ ...r })) }))).toBe(key)
    expect(planKey(s, data({}, { recipes: RECIPES.map((r) => (r.id === 'veg' ? { ...r, ingredients: [...r.ingredients, '1 cup peanuts'] } : r)) }))).not.toBe(key)
  })

  it('keeps a plan failure message and clears busy', () => {
    const s = reviewReducer(fresh(), { type: 'planFailed', message: 'boom' })
    expect(s).toMatchObject({ busy: false, notice: 'boom' })
    expect(reviewReducer(s, { type: 'dismissNotice' }).notice).toBeNull()
  })
})

describe('a chosen recipe (Swap)', () => {
  const ids = (s: ReviewState) => s.plan!.slots.map((x) => x.recipeId)
  /** A recipe that the plan of `d` does not hold. */
  const other = (s: ReviewState) => RECIPES.map((r) => r.id).find((id) => !ids(s).includes(id))!
  const choose = (s: ReviewState, key: string, recipeId: string) => reviewReducer(s, { type: 'choose', key, recipeId })
  const replanned = (s: ReviewState, d: ReviewData) => reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })

  it('changes only that slot', () => {
    const d = data()
    const s = planned(d)
    const next = choose(s, TUE, other(s))
    expect(ids(next)[1]).toBe(other(s))
    expect(ids(next).filter((_, i) => i !== 1)).toEqual(ids(s).filter((_, i) => i !== 1))
    expect(next.chosen[TUE]).toBe(other(s))
    expect(planKey(next, d)).toBe(planKey(s, d))
  })

  it('is kept by a re-plan, as a proposal, and let go by Shuffle', () => {
    const d = data()
    let s = planned(d)
    const id = other(s)
    s = replanned(reviewReducer(choose(s, TUE, id), { type: 'toggleSkip', key: WED }), d)
    expect(ids(s)[1]).toBe(id)
    expect(s.plan!.slots[1].source).toBe('planned')
    expect(buildRows(s, d)[1].status).toBe('proposal')
    expect(reviewReducer(s, { type: 'shuffle' }).chosen).toEqual({})
  })

  it('is forgotten when its slot is left empty, and when the planning options change', () => {
    const s = choose(planned(data()), TUE, 'veg')
    expect(reviewReducer(s, { type: 'toggleSkip', key: TUE }).chosen).toEqual({})
    expect(reviewReducer(s, { type: 'options', patch: { diet: ['vegetarian'] } }).chosen).toEqual({})
  })

  it('is not kept once the food settings leave it out, and neither is a locked one', () => {
    const d = data()
    let s = choose(planned(d), TUE, 'peanut')
    s = reviewReducer(s, { type: 'toggleLock', key: MON })
    const monday = ids(s)[0]!
    const strict = data({}, { dietaryRestrictions: ['nut-free'] })
    expect(planKey(s, strict)).not.toBe(planKey(s, d))
    expect(ids(replanned(s, strict))).not.toContain('peanut')
    const gone = data({}, { recipes: RECIPES.filter((r) => r.id !== monday && r.id !== 'peanut') })
    expect(ids(replanned(s, gone))).not.toContain(monday)
    expect(ids(replanned(s, gone))).not.toContain('peanut')
  })

  it('has no reasons of the dish it took the place of', () => {
    const s = planned(data())
    expect(s.plan!.slots[1].reasons).not.toEqual([])
    expect(choose(s, TUE, other(s)).plan!.slots[1]).toEqual({ date: '2026-12-08', slot: 'dinner', recipeId: other(s), source: 'planned', reasons: [] })
  })

  it('is forgotten when the meal of its day is kept after all', () => {
    const d = data({ [TUE]: { id: 'm', recipeId: 'stew', title: 'Stew' } })
    let s = replanned(reviewReducer(planned(d), { type: 'toggleOpen', key: TUE }), d)
    s = choose(s, TUE, other(s))
    expect(s.chosen[TUE]).toBeDefined()
    expect(reviewReducer(s, { type: 'toggleOpen', key: TUE }).chosen).toEqual({})
  })

  it('cannot be put on a locked proposal or a meal that stays', () => {
    const d = data({ [TUE]: { id: 'm', recipeId: 'stew', title: 'Stew' } })
    const s = planned(d)
    expect(choose(s, TUE, 'veg')).toBe(s)
    const locked = reviewReducer(s, { type: 'toggleLock', key: MON })
    expect(choose(locked, MON, 'veg')).toBe(locked)
  })
})

describe('a locked or chosen dish that a re-plan takes away', () => {
  /** Monday is locked, Tuesday has the peanut noodles, chosen with Swap. */
  function held(d: ReviewData): ReviewState {
    const s = planned(d, { startDate: START })
    const free = s.plan!.slots.map((x) => (x.recipeId === 'peanut' ? { ...x, recipeId: 'veg' } : x))
    const chosen = reviewReducer({ ...s, plan: { ...s.plan!, slots: free } }, { type: 'choose', key: TUE, recipeId: 'peanut' })
    return reviewReducer(chosen, { type: 'toggleLock', key: MON })
  }
  const replan = (s: ReviewState, d: ReviewData) => {
    const plan = planWeek(s, d)
    return reviewReducer(s, { type: 'planned', plan, notice: lostNotice(s, d, plan) })
  }
  const at = (s: ReviewState, key: string) => s.plan!.slots.find((x) => slotKey(x.date, x.slot) === key)!.recipeId

  it('ends its lock or choice, and the user is told why', () => {
    const s = held(data())
    const next = replan(s, data({}, { dietaryRestrictions: ['nut-free'] }))
    expect(at(next, TUE)).not.toBe('peanut')
    expect(next.chosen).toEqual({})
    expect(next.pinned).toEqual({ [MON]: true })
    expect(next.notice).toBe('Peanut noodles does not fit your food settings any more. Tue 8 dinner was planned again.')
    // The dish that came instead is nobody's choice: the next plan does not hold it.
    expect(fixedMeals(next, data())).toEqual([expect.objectContaining({ date: '2026-12-07' })])

    const both = replan(reviewReducer(s, { type: 'toggleLock', key: TUE }), data({}, { dietaryRestrictions: ['nut-free'] }))
    expect(both.pinned).toEqual({ [MON]: true })
  })

  it('counts the foods to leave out as they are stored now', () => {
    const s = held(data())
    const live = data({}, { food: { includeTags: [], excludeTags: [], excludeIngredients: ['peanut'] } })
    expect(planKey(s, live)).not.toBe(planKey(s, data()))
    expect(constraintsOf(s, live).excludeIngredients).toEqual(['peanut'])
    const next = replan(s, live)
    expect(next.plan!.slots.map((x) => x.recipeId)).not.toContain('peanut')
    expect(next.notice).toContain('does not fit your food settings any more')
  })

  it('is given up when somebody edits an ingredient that is left out into it', () => {
    const rules = { dietaryRestrictions: ['nut-free'] }
    const others = RECIPES.filter((r) => r.id !== 'peanut')
    const before = data({}, { recipes: [...others, recipe('peanut', 'Noodles', ['8 oz noodles'])], ...rules })
    const edited = data({}, { recipes: [...others, recipe('peanut', 'Noodles', ['8 oz noodles', '1 cup peanuts'])], ...rules })
    const s = held(before)
    expect(planKey(s, edited)).not.toBe(planKey(s, before))
    expect(at(replan(s, before), TUE)).toBe('peanut')
    expect(at(replan(s, edited), TUE)).not.toBe('peanut')
  })

  it('does not blame the food settings for a recipe that is for another meal now', () => {
    const cake = data({}, { recipes: RECIPES.map((r) => (r.id === 'peanut' ? { ...r, tags: ['Breakfast'] } : r)) })
    expect(replan(held(data()), cake).notice).toBe('Peanut noodles is not a recipe for dinner any more. Tue 8 dinner was planned again.')
  })

  it('says when the recipe was deleted, or the check failed', () => {
    const s = held(data())
    expect(replan(s, data({}, { recipes: RECIPES.filter((r) => r.id !== 'peanut') })).notice).toBe('The recipe for Tue 8 dinner was deleted. Tue 8 dinner was planned again.')
    const unreadable = data({}, { recipes: RECIPES.map((r) => (r.id === 'peanut' ? { ...r, get tags(): string[] { throw new Error('unreadable') } } : r)) })
    expect(fixedMeals(s, unreadable).map((m) => m.date)).toEqual(['2026-12-07'])
    expect(lostNotice(s, unreadable, planned(data()).plan!)).toBe('Peanut noodles could not be checked against your food settings. Tue 8 dinner was planned again.')
  })

  it('gives way to a meal that arrives, and is not lost when that meal is the dish itself', () => {
    const s = held(data())
    const arrived = data({ [TUE]: { id: 'm', recipeId: 'stew', title: 'Stew' } })
    expect(fixedMeals(s, arrived).filter((m) => m.date === '2026-12-08')).toEqual([{ date: '2026-12-08', slot: 'dinner', recipeId: 'stew' }])
    const next = replan(s, arrived)
    expect(next.notice).toBe('Tue 8 dinner has a meal by now, so Peanut noodles is not in the plan any more.')
    expect(next.chosen).toEqual({})
    expect(replan(s, data({ [TUE]: { id: 'm', recipeId: 'peanut', title: 'Peanut noodles' } })).notice).toBeNull()
  })

  it('names three dishes at most', () => {
    let s = planned(data())
    for (const x of s.plan!.slots) s = reviewReducer(s, { type: 'toggleLock', key: slotKey(x.date, x.slot) })
    const notice = replan(s, data({}, { recipes: [recipe('new', 'New', ['1 cup rice'])] })).notice!
    expect(notice.match(/was deleted/g)).toHaveLength(3)
    expect(notice).toMatch(/4 more dishes were planned again\.$/)
  })

  it('says nothing when all of them stay, and after Shuffle, which lets a choice go', () => {
    const d = data()
    const s = held(d)
    expect(lostNotice(s, d, planWeek(s, d))).toBeNull()
    const shuffled = reviewReducer(s, { type: 'shuffle' })
    expect(lostNotice(shuffled, d, planWeek(shuffled, d))).toBeNull()
  })
})

describe('a diet or a tag that is stored while the sheet is open', () => {
  it('counts for this visit, keeps the locks, and can be turned off here', () => {
    let s = reviewReducer(planned(data()), { type: 'toggleLock', key: MON })
    s = reviewReducer(s, { type: 'stored', diet: ['vegetarian'], excludeTags: ['spicy'] })
    expect(s.options).toMatchObject({ diet: ['vegetarian'], excludeTags: ['spicy'] })
    expect(s).toMatchObject({ busy: true, pinned: { [MON]: true } })
    expect(reviewReducer(s, { type: 'stored', diet: ['vegetarian'], excludeTags: [] })).toBe(s)
    expect(reviewReducer(s, { type: 'options', patch: { diet: [] } }).options.diet).toEqual([])
  })
})

describe('rows in pieces', () => {
  const pantry = ['flour', 'eggs', 'lettuce', 'rice', 'onions'].map((name) => ({ name }))

  it('say nothing new until the words are there, then what buildRows says', () => {
    const kept = keepRowWords()
    const d = data({}, { pantry, today: START, history: new Map(), rowWords: kept })
    const s = planned(d)
    expect(keptRows(s, d, kept)).toMatchObject({ waiting: true, incomplete: true })
    const steps = rowWordsSteps(s, d, kept)
    let count = 0
    while (!steps.next().done) count++
    expect(count).toBeGreaterThan(20)
    const { rows, waiting, incomplete } = keptRows(s, d, kept)
    expect({ waiting, incomplete }).toEqual({ waiting: false, incomplete: false })
    expect(rows).toEqual(buildRows(s, { ...d, rowWords: undefined }))
    expect(rows[0].reasons).not.toEqual([])
  })

  it('keep the old lines while other food settings are worked out, and make new ones then', () => {
    const kept = keepRowWords()
    const before = data({}, { recipes: [recipe('salad', 'Salad', ['1 head lettuce', '1 lemon'])], pantry, today: START, history: new Map(), rowWords: kept })
    const s = planned(before)
    const lines = buildRows(s, before)[0].reasons
    expect(lines).toContain('To buy: lemon.')
    const after = { ...before, pantry: [...pantry, { name: 'lemon' }] }
    const old = keptRows(s, after, kept)
    expect(old).toMatchObject({ waiting: true, incomplete: false })
    expect(old.rows[0].reasons).toEqual(lines)
    expect(buildRows(s, after)[0].reasons).not.toContain('To buy: lemon.')
    // An edited recipe is another one, although its id is the same.
    const edited = { ...after, recipes: [recipe('salad', 'Salad', ['1 head lettuce', '1 lime'])] }
    expect(keptRows(s, edited, kept).waiting).toBe(true)
    expect(buildRows(s, edited)[0].reasons).toContain('To buy: lime.')
  })

  it('miss only the words of a dish that was chosen', () => {
    const kept = keepRowWords()
    const d = data({}, { pantry, today: START, rowWords: kept })
    const s = planned(d)
    buildRows(s, d)
    const id = RECIPES.map((r) => r.id).find((x) => !s.plan!.slots.some((e) => e.recipeId === x))!
    const next = reviewReducer(s, { type: 'choose', key: TUE, recipeId: id })
    expect(keptRows(next, d, kept).incomplete).toBe(true)
    expect(keptRows(reviewReducer(s, { type: 'toggleLock', key: MON }), d, kept).waiting).toBe(false)
  })

  it('do not hold the sheet up when the words of a dish cannot be made', () => {
    const kept = keepRowWords()
    const d = data({}, { rowWords: kept })
    const s = planned(d)
    const broken = { ...d, history: { get: () => ({ lastDate: null, count: 0, upcoming: { some: () => { throw new Error('unreadable') } } }) } as never }
    expect(buildRows(s, broken)[0].reasons).toEqual(s.plan!.slots[0].reasons.map((r) => r.text))
    expect(keptRows(s, broken, kept)).toMatchObject({ waiting: false, incomplete: false })
  })
})

describe('rows', () => {
  it('groups by day', () => {
    const d = data()
    const s = planned(d, { slots: ['lunch', 'dinner'] })
    const groups = groupRows(buildRows(s, d))
    expect(groups).toHaveLength(7)
    expect(groups[0].rows.map((r) => r.slot)).toEqual(['lunch', 'dinner'])
    expect(groups[0].day).toBe('Mon 7')
  })

  it('says what the suggestions say, and what is to buy', () => {
    // Five items that are not staples: the pantry is in use. Monday is 7 December, the lettuce is good until the 9th.
    const pantry = [{ name: 'flour' }, { name: 'eggs' }, { name: 'lettuce', expiresOn: '2026-12-09' }, { name: 'rice' }, { name: 'onions' }]
    const d = data({}, { recipes: [recipe('pasta', 'Pasta', ['2 cups flour', '3 eggs']), recipe('salad', 'Salad', ['1 head lettuce', '1 lemon'])], pantry, today: START, history: new Map() })
    const rows = buildRows(planned(d), d)
    const lines = (title: string) => rows.find((r) => r.title === title)!.reasons
    expect(lines('Pasta')[0]).toBe('You have everything. Not planned in the last year.')
    expect(lines('Salad')).toEqual(['You have 1 of 2 ingredients. Use the lettuce by Wednesday.', 'To buy: lemon.'])
    expect(rowA11ySummary(rows.find((r) => r.title === 'Salad')!)).toContain('Use the lettuce by Wednesday. To buy: lemon.')
  })

  it('says nothing about the past without a history', () => {
    const d = data()
    for (const row of buildRows(planned(d), d)) expect(row.reasons.join(' ')).not.toMatch(/Not planned|Not made|Made |often/)
  })

  it('keeps the planner\'s words for a dish that it has to repeat', () => {
    const d = data({}, { recipes: [RECIPES[0]], history: new Map(), today: START })
    const rows = buildRows(planned(d), d)
    expect(rows[0].reasons).toEqual(['Not planned in the last year.'])
    expect(rows[1].reasons).toEqual(['Repeats a recipe from 1 day away because no other recipe was eligible'])
  })

  it('does not say that a dish rested when it is planned before that day', () => {
    // Planned today, Monday 30 November; the week that is planned starts a week later.
    const history = new Map([['veg', { lastDate: '2026-10-01', count: 1, upcoming: ['2026-11-30'] }]])
    const d = data({}, { recipes: [recipe('veg', 'Veggie bowl', ['1 cup rice'])], history, today: '2026-11-30' })
    expect(buildRows(planned(d), d)[0].reasons).toEqual([])
    const rested = data({}, { recipes: d.recipes, history: new Map([['veg', { lastDate: '2026-10-01', count: 1, upcoming: [] }]]), today: '2026-11-30' })
    expect(buildRows(planned(rested), rested)[0].reasons).toEqual(['Not made for 2 months.'])
  })

  it('says that a dish rested only for its first use in the plan', () => {
    const history = new Map(['veg', 'curry'].map((id) => [id, { lastDate: '2026-10-01', count: 1, upcoming: [] }]))
    // Two recipes for a week without a no-repeat window: each comes again.
    const d = data({}, { recipes: RECIPES.filter((r) => r.id === 'veg' || r.id === 'curry'), history, today: START, noRepeatDays: 0 })
    const s = planned(d)
    expect(s.plan!.slots.some((x) => x.reasons.some((r) => r.code === 'repeat_fallback'))).toBe(false)
    const seen = new Set<string>()
    for (const [i, row] of buildRows(s, d).entries()) {
      const id = s.plan!.slots[i].recipeId!
      expect(row.reasons.join(' '), row.day).toBe(seen.has(id) ? '' : 'Not made for 2 months.')
      seen.add(id)
    }
    expect(seen.size).toBe(2)
  })

  it('does not say that a dish rested when a meal that stays has it earlier in the week', () => {
    const d = data({ [MON]: { id: 'm', recipeId: 'stew', title: 'Stew, Veggie bowl', linkedRecipeIds: ['stew', 'veg'] } }, { recipes: RECIPES.filter((r) => r.id === 'veg'), history: new Map(), today: START, noRepeatDays: 0 })
    for (const row of buildRows(planned(d, { slots: ['dinner'] }), d)) expect(row.reasons.join(' ')).not.toContain('Not planned')
  })

  it('says first when the food rules had no ingredients to look at, and nothing without food rules', () => {
    const d = data({}, { ingredientsKnown: (id) => id !== 'veg', dietaryRestrictions: ['nut-free'] })
    const s = planned(d)
    for (const row of buildRows(s, d)) {
      const id = s.plan!.slots.find((x) => slotKey(x.date, x.slot) === row.key)!.recipeId
      expect(row.reasons.indexOf('Ingredients not known.'), row.day).toBe(id === 'veg' ? 0 : -1)
    }
    const row = buildRows(s, d).find((r) => r.title === 'Veggie bowl')!
    expect(rowA11ySummary(row)).toContain('Ingredients not known.')
    const free = { ...d, dietaryRestrictions: [] }
    expect(buildRows(s, free).flatMap((r) => r.reasons)).not.toContain('Ingredients not known.')
  })

  it('hands diets that are no list to the engine, which warns', () => {
    const broken = data({}, { dietaryRestrictions: { nuts: true } as never })
    expect(planned(broken).plan!.warnings.map((w) => w.message)).toContainEqual(expect.stringContaining('is not a list'))
  })

  it('says to use up an item on one row only', () => {
    const pantry = [{ name: 'lettuce', expiresOn: '2026-12-13' }, ...['flour', 'eggs', 'rice', 'onions'].map((name) => ({ name }))]
    const recipes = Array.from({ length: 9 }, (_, i) => recipe(`s${i}`, `Salad ${i}`, ['1 head lettuce', `1 cup thing${i}`]))
    const d = data({}, { recipes, pantry, today: '2026-12-11', history: new Map() })
    const said = buildRows(planned(d), d).filter((r) => r.reasons.join(' ').includes('Use the lettuce'))
    expect(said.map((r) => r.day)).toEqual(['Fri 11'])
  })

  it('says nothing about the pantry or the past for a day that is over', () => {
    const pantry = ['flour', 'eggs', 'lettuce', 'rice', 'onions', 'beef', 'tortillas', 'stock', 'carrots'].map((name) => ({ name }))
    const history = new Map(RECIPES.map((r) => [r.id, { lastDate: '2026-10-01', count: 9, upcoming: [] }]))
    const d = data({}, { pantry, history, today: '2026-12-09' })
    const rows = buildRows(planned(d, { includePast: true }), d)
    expect(rows.slice(0, 2).map((r) => r.reasons)).toEqual([[], []])
    expect(rows[2].reasons).not.toEqual([])
  })

  it('returns no rows before the first plan', () => {
    expect(buildRows(fresh(), data())).toEqual([])
    expect(assemblePlan(fresh(), data())).toBeNull()
  })
})

describe('shopping preview', () => {
  const list = { id: 'groc', list_type: 'shopping' }

  it('lists additions for the proposals and the leftovers the planner reports', () => {
    const d = data({}, { recipes: [RECIPES[0], RECIPES[2]] })
    const s = planned(d)
    const p = shoppingPreview(s, d, list, [])
    expect(p.error).toBeNull()
    expect(p.additions.some((l) => /flour/.test(l))).toBe(true)
    expect(p.unparseable).toContain('Salad: !!!')
    expect(p.headings).toContain('Salad: For the dressing:')
  })

  it('says need 3, list says 2', () => {
    const d = data({}, { recipes: [recipe('a', 'Bread', ['3 cups flour'])] })
    const s = planned(d, { startDate: START })
    const p = shoppingPreview(s, d, list, [{ text: '2 cups flour', checked: false }])
    expect(p.shortfalls.length).toBeGreaterThan(0)
    expect(p.shortfalls[0]).toMatch(/^flour: need .*cups flour.*list says 2 cups flour$/i)
    expect(p.additions.some((l) => /flour/.test(l))).toBe(false)
  })

  it('leaves out staples and counts them', () => {
    const d = data({}, { recipes: [recipe('a', 'Bread', ['3 cups flour', '1 lb butter'])], staples: ['flour'] })
    const p = shoppingPreview(planned(d), d, list, [])
    expect(p.stapleCount).toBe(1)
    expect(p.additions.join(' ')).not.toMatch(/flour/)
    expect(p.additions.join(' ')).toMatch(/butter/)
  })

  it('only buys for new or changed meals unless includeExisting is on', () => {
    // 'chili beans' only come from the existing meal's recipe; the repeat window keeps it out of the other days
    const chili = recipe('chili', 'Chili', ['2 cans chili beans'])
    const d = data({ [TUE]: { id: 'm', recipeId: 'chili', title: 'Chili' } }, { recipes: [...RECIPES, chili] })
    const s = planned(d)
    expect(shoppingPreview(s, d, list, []).additions.join(' ')).not.toMatch(/chili beans/)
    const all = reviewReducer(s, { type: 'options', patch: { includeExisting: true } })
    expect(shoppingPreview(all, d, list, []).additions.join(' ')).toMatch(/chili beans/)
  })

  it('refuses a list that is not a shopping list or is missing', () => {
    const d = data()
    const s = planned(d)
    expect(shoppingPreview(s, d, { id: 't', list_type: 'todo' }, []).error).toMatch(/shopping list/)
    expect(shoppingPreview(s, d, null, []).error).toBe('Choose a shopping list.')
    expect(shoppingPreview(fresh(), d, list, []).additions).toEqual([])
  })

  it('shortfallText words one or many lines', () => {
    expect(shortfallText({ name: 'Eggs', needed: ['12 eggs'], existing: ['6 eggs'] })).toBe('Eggs: need 12 eggs, list says 6 eggs')
    expect(shortfallText({ name: 'Rice', needed: ['2 cups rice', '1 package rice'], existing: ['rice'] })).toBe(
      'Rice: need 2 cups rice + 1 package rice, list says rice'
    )
    expect(shortfallText({ name: 'Salt' })).toBe('Salt: need some, list says it')
  })
})

describe('apply options', () => {
  it('maps the toggles', () => {
    const d = data()
    const s = planned(d)
    const plan = assemblePlan(s, d)!
    expect(buildApplyOptions(s, plan, d)).toEqual({
      calendar: true,
      groceries: { listId: 'groc', householdSize: 2, includeLocked: false, includeUnchanged: false },
      food: { includeTags: [], excludeTags: [], excludeIngredients: [], known: { includeTags: [], excludeTags: [] } },
    })
    const off = reviewReducer(s, { type: 'options', patch: { calendar: false, groceries: false, includeExisting: true } })
    expect(buildApplyOptions(off, plan, d)).toMatchObject({ calendar: false })
    expect(buildApplyOptions(off, plan, d).groceries).toBeUndefined()
    const noList = reviewReducer(s, { type: 'options', patch: { listId: null } })
    expect(buildApplyOptions(noList, plan, d).groceries).toBeUndefined()
    const incl = reviewReducer(s, { type: 'options', patch: { includeExisting: true } })
    expect(buildApplyOptions(incl, plan, d).groceries).toMatchObject({ includeLocked: true, includeUnchanged: true })
  })

  it('passes the food rules of the visit, and the stored tags that it knew', () => {
    const d = data({}, { food: { includeTags: ['vegetarian'], excludeTags: ['spicy'], excludeIngredients: ['peanut'] } })
    // The user turned the vegetarian diet off for this visit and leaves eggs out.
    const s = planned(d, { diet: [], excludeTags: ['spicy'], excludeIngredients: ['egg'] })
    expect(buildApplyOptions(s, assemblePlan(s, d)!, d).food).toEqual({
      includeTags: [],
      excludeTags: ['spicy'],
      excludeIngredients: ['egg'],
      known: { includeTags: ['vegetarian'], excludeTags: ['spicy'] },
    })
  })
})

describe('summary text', () => {
  const summary = (over: Partial<ApplySummary> = {}): ApplySummary => ({
    plannerVersion: PLANNER_VERSION,
    seed: 's',
    slots: [
      { date: '2026-12-07', slot: 'dinner', recipeId: 'pasta', status: 'created', title: 'Pasta' },
      { date: '2026-12-08', slot: 'dinner', recipeId: 'curry', status: 'replaced', title: 'Curry', previousTitle: 'Soup', previousRecipeId: 'soup' },
      { date: '2026-12-09', slot: 'dinner', recipeId: 'stew', status: 'skipped', reason: 'existing_meal', title: 'Chili' },
      { date: '2026-12-10', slot: 'dinner', recipeId: 'stew', status: 'skipped', reason: 'locked' },
      { date: '2026-12-11', slot: 'dinner', recipeId: null, status: 'skipped', reason: 'empty' },
      { date: '2026-12-12', slot: 'dinner', recipeId: 'tacos', status: 'unchanged', title: 'Tacos' },
    ],
    meals: { created: 1, replaced: 1, unchanged: 1, skipped: 3 },
    skipped: [],
    events: { created: 2, updated: 0, unchanged: 1 },
    groceries: null,
    ...over,
  })

  it('counts, replaced slots with previous titles, skipped with reasons', () => {
    const s = summary()
    s.skipped = s.slots.filter((x) => x.status === 'skipped')
    const t = formatSummary(s)
    expect(t.headline).toBe('1 meal added, 1 replaced, 1 unchanged')
    expect(t.events).toBe('Calendar: 2 events added')
    expect(t.groceries).toBeNull()
    expect(t.replaced).toEqual(['Tue 8 dinner: Curry replaced Soup'])
    expect(t.skipped).toEqual(['Wed 9 dinner: kept your meal (Chili)'])
    expect(t.notes).toEqual([])
  })

  it('reports groceries, shortfalls and unparseable lines', () => {
    const t = formatSummary(
      summary({
        groceries: {
          listId: 'groc',
          added: [{ id: 'i1' } as never, { id: 'i2' } as never],
          skipped: [],
          shortfalls: [{ key: 'flour', name: 'Flour', reason: 'on_list', needed: ['3 cups flour'], existing: ['2 cups flour'] }],
          unparseable: [{ recipeId: 'salad', line: '!!!' }],
          headings: [],
          additions: [],
        },
      }),
      'Groceries'
    )
    expect(t.groceries).toBe('2 items added to Groceries')
    expect(t.notes).toEqual(['Flour: need 3 cups flour, list says 2 cups flour', 'Not an ingredient: !!!'])
  })

  it('handles a single meal and no events', () => {
    const t = formatSummary(summary({ meals: { created: 1, replaced: 0, unchanged: 0, skipped: 0 }, events: { created: 0, updated: 0, unchanged: 0 } }))
    expect(t.headline).toBe('1 meal added')
    expect(t.events).toBeNull()
  })
})

// A plan literal is enough to prove assemblePlan does not mutate its input.
it('assemblePlan does not change the working plan', () => {
  const d = data({ [TUE]: { id: 'm', recipeId: 'stew', title: 'Stew' } })
  const s = planned(d)
  const snapshot = JSON.stringify(s.plan)
  assemblePlan(s, d)
  expect(JSON.stringify(s.plan)).toBe(snapshot)
  const plan = s.plan as MealPlan
  expect(plan.slots).toHaveLength(7)
})

describe('reopening the sheet', () => {
  const existing = { [TUE]: { id: 'm1', recipeId: 'stew', title: 'Stew' } }

  it('open drops a cancelled Replace, locks, skips and swaps, so Apply cannot overwrite the meal', () => {
    const d = data(existing)
    let s = planned(d)
    s = reviewReducer(s, { type: 'toggleOpen', key: TUE })
    s = reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    s = reviewReducer(s, { type: 'toggleLock', key: MON })
    s = reviewReducer(s, { type: 'toggleSkip', key: WED })
    s = reviewReducer(s, { type: 'options', patch: { calendar: false, includeExisting: true } })
    expect(buildApplyOptions(s, assemblePlan(s, d)!, d).replace).toEqual([{ date: '2026-12-08', slot: 'dinner' }])

    // cancel, open again
    const again = reviewReducer(s, { type: 'open', startDate: START })
    expect(again).toEqual(fresh({ listId: null }))
    expect(again.opened).toEqual({})
    expect(again.plan).toBeNull()
    expect(again.busy).toBe(true)
    const replanned = reviewReducer(again, { type: 'planned', plan: planWeek(again, d) })
    expect(buildRows(replanned, d).find((r) => r.key === TUE)).toMatchObject({ status: 'kept', title: 'Stew' })
    expect(buildApplyOptions(replanned, assemblePlan(replanned, d)!, d).replace).toBeUndefined()
  })

  it('open starts on the week given', () => {
    const s = reviewReducer(fresh(), { type: 'open', startDate: '2026-12-14' })
    expect(s.options.startDate).toBe('2026-12-14')
  })
})

describe('past days', () => {
  const WED_TODAY = '2026-12-09'

  it('are not planned by default in the current week and show as past rows', () => {
    const d = data({ [MON]: { id: 'p', recipeId: 'soup', title: 'Soup' } }, { today: WED_TODAY })
    const s = planned(d)
    const rows = buildRows(s, d)
    expect(rows).toHaveLength(7)
    expect(rows.slice(0, 2).map((r) => [r.day, r.status, r.actions])).toEqual([
      ['Mon 7', 'past', []],
      ['Tue 8', 'past', []],
    ])
    expect(rows[0].title).toBe('Soup')
    expect(rows.slice(2).every((r) => r.status === 'proposal')).toBe(true)
    // nothing before today reaches apply, events or groceries
    const plan = assemblePlan(s, d)!
    expect(plan.slots.map((x) => x.date)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
    expect(planStart(s.options, WED_TODAY)).toBe(WED_TODAY)
    expect(isPastDate('2026-12-08', s.options, WED_TODAY)).toBe(true)
    expect(isPastDate(WED_TODAY, s.options, WED_TODAY)).toBe(false)
  })

  it('count for repeats: a past recipe is not proposed again within the window', () => {
    const d = data({ [MON]: { id: 'p', recipeId: 'soup', title: 'Soup' } }, { today: WED_TODAY })
    const ids = planWeek(fresh(), d).slots.map((x) => x.recipeId)
    expect(ids).not.toContain('soup')
  })

  it('can be included, and the option is offered only when the week has past days', () => {
    const d = data({}, { today: WED_TODAY })
    let s = fresh()
    s = reviewReducer(s, { type: 'options', patch: { includePast: true } })
    expect(s.busy).toBe(true)
    s = reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    expect(buildRows(s, d).every((r) => r.status === 'proposal')).toBe(true)
    expect(weekHasPast(START, WED_TODAY)).toBe(true)
    expect(weekHasPast('2026-12-14', WED_TODAY)).toBe(false)
    expect(weekHasPast(START, null)).toBe(false)
  })

  it('a week entirely in the past plans nothing', () => {
    const d = data({}, { today: '2026-12-20' })
    const s = planned(d)
    expect(s.plan!.slots).toEqual([])
    expect(buildRows(s, d).every((r) => r.status === 'past')).toBe(true)
    expect(hasProposals(assemblePlan(s, d))).toBe(false)
  })

  it('planKey changes with today and includePast', () => {
    const s = fresh()
    expect(planKey(s, data({}, { today: '2026-12-08' }))).not.toBe(planKey(s, data({}, { today: '2026-12-09' })))
    expect(planKey(reviewReducer(s, { type: 'options', patch: { includePast: true } }), data())).not.toBe(planKey(s, data()))
  })
})

describe('replan debounce', () => {
  it('waits for chip taps once there is a plan, but not for the first plan', () => {
    expect(debounceDelay({ plan: null })).toBe(0)
    expect(debounceDelay(planned(data()))).toBe(PLAN_DEBOUNCE_MS)
    expect(PLAN_DEBOUNCE_MS).toBe(250)
  })
})

describe('rows of an empty opened slot', () => {
  it('does not claim to replace anything when there is no proposal', () => {
    const d = data({ [TUE]: { id: 'm', recipeId: 'stew', title: 'Stew' } }, { recipes: [] })
    let s = planned(d)
    s = reviewReducer(s, { type: 'toggleOpen', key: TUE })
    s = reviewReducer(s, { type: 'planned', plan: planWeek(s, d) })
    const row = buildRows(s, d).find((r) => r.key === TUE)!
    expect(row.status).toBe('empty')
    expect(row.replacesTitle).toBeNull()
    expect(row.actions).toEqual(['keep'])
  })
})

describe('row labels', () => {
  it('words buttons and rows for a screen reader', () => {
    const d = data({ [TUE]: { id: 'm', recipeId: 'stew', title: 'Stew' } })
    let s = planned(d)
    const rows = buildRows(s, d)
    expect(actionA11yLabel(rows[0], 'swap')).toBe(`Swap Mon 7 dinner, ${rows[0].title}`)
    expect(rowA11ySummary(rows[1])).toBe('Tue 8 dinner: Stew, already planned')
    s = reviewReducer(s, { type: 'toggleLock', key: MON })
    expect(rowA11ySummary(buildRows(s, d)[0])).toMatch(/^Mon 7 dinner: .+, locked/)
    expect(ACTION_LABELS.keep).toBe('Keep my meal')
  })
})

describe('meal preferences (issue #173)', () => {
  const eaters = (plan: MealPlan) => new Set(plan.slots.map((s) => s.recipeId).filter(Boolean))

  it('dietary restrictions are hard filters for a week and for a swap, and say why in Left out', () => {
    const d = data({}, { dietaryRestrictions: ['vegetarian', 'dairy-free', 'nut-free', 'gluten-free'] })
    const plan = planWeek(fresh(), d)
    // Pasta (flour, eggs), stew and tacos (beef, flour, tortillas) and the peanut noodles break a restriction. The rest do not.
    const allowed = new Set(['veg', 'soup', 'curry', 'salad'])
    for (const id of eaters(plan)) expect(allowed.has(id as string)).toBe(true)
    expect(plan.excluded.map((e) => e.recipeId).sort()).toEqual(['pasta', 'peanut', 'stew', 'tacos'])
    expect(plan.excluded.find((e) => e.recipeId === 'stew')?.reason).toBe('Not vegetarian')
    expect(excludedLines(plan, RECIPES, 20).lines).toContain('Stew: Not vegetarian')
  })

  it('no restrictions or cuisines leaves the plan exactly as before', () => {
    const base = JSON.stringify(planWeek(fresh(), data()))
    expect(JSON.stringify(planWeek(fresh(), data({}, { dietaryRestrictions: [], preferredCuisines: [] })))).toBe(base)
  })

  it('preferred cuisines nudge the plan, deterministically, and remove nothing', () => {
    const tagged = RECIPES.map((r) => (r.id === 'curry' ? { ...r, tags: ['indian'] } : r))
    const d = data({}, { recipes: tagged, preferredCuisines: ['Indian'] })
    const a = planWeek(fresh(), d)
    expect(JSON.stringify(planWeek(fresh(), d))).toBe(JSON.stringify(a))
    expect(a.excluded).toEqual([])
    const curryDays = a.slots.filter((s) => s.recipeId === 'curry')
    expect(curryDays.length).toBeGreaterThan(0)
    expect(curryDays.every((s) => s.score!.cuisine > 0)).toBe(true)
    expect(a.plannerVersion).toBe(PLANNER_VERSION)
  })
})
