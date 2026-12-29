/**
 * The JSON schemas sent to a provider, and the strict reading of the answers.
 *
 * The schemas are fixed. Anthropic keeps a schema for up to 24 hours, apart from the conversation, so
 * nothing of the household may be in one: the aliases are always r1 to r60, however many are sent.
 * The API rejects maxItems and number limits (HTTP 400) and does not enforce string lengths, so none of
 * these is in a schema and all of them are checked here.
 * https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules
 *
 * An answer is used only when it is exactly valid. Nothing is repaired: no cut-off JSON is completed,
 * no missing field is filled in and no extra field is dropped. (`readFoods` leaves out a name that is too long.) The one thing that is evened out is the
 * capitalization of the fixed words, because models up to Claude 5.5 may change it and the
 * documentation says to compare without it.
 * https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models
 */
import { PLAN_SLOTS } from '@skylite/shared'
import { WEEKDAYS, type PhotoAnswers, type PhotoFoods, type PhotoRecipe, type PhotoTask, type PlanAnswer, type PlanPayload, type RecipeAnswer, type Task, type Tasks } from './types'

export const MAX_ALIASES = 60
export const ALIASES: readonly string[] = Array.from({ length: MAX_ALIASES }, (_, i) => `r${i + 1}`)

/** Seven days with every meal. */
export const MAX_CHOICES = WEEKDAYS.length * PLAN_SLOTS.length
export const MIN_INGREDIENTS = 2
export const MAX_INGREDIENTS = 40
export const MAX_STEPS = 40
export const MAX_LINE_CHARS = 500
export const MAX_TITLE_CHARS = 100
export const MAX_FOODS = 60
export const MAX_FOOD_CHARS = 60
/** A recipe on up to six photographed pages. It is a copy, so it can be longer than one that a model makes up. */
export const MAX_COPIED_LINES = 100
export const MAX_COPIED_CHARS = 1000

/**
 * Characters that show nothing: format characters (soft hyphen, zero width space, joiners, direction marks, tags),
 * variation selectors and fillers. They are deleted, not replaced by a space, so a soft hyphen in "peanut" leaves "peanut".
 */
export const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu

const text = { type: 'string' } as const
const words = (values: readonly string[]) => ({ type: 'string', enum: [...values] })
const list = (items: object) => ({ type: 'array', items })
const object = (properties: Record<string, object>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

export const SCHEMAS: Readonly<Record<Task | PhotoTask, object>> = {
  plan: object({
    choices: list(object({ weekday: words(WEEKDAYS), meal: words(PLAN_SLOTS), recipe: words(ALIASES) })),
  }),
  recipe: object({ title: text, description: text, ingredients: list(text), steps: list(text) }),
  photo: object({ foods: list(text), maybe: list(text) }),
  recipe_photo: object({ title: text, description: text, ingredients: list(text), steps: list(text) }),
}

type Reader<T> = (v: unknown) => T | undefined

/** The object when it has exactly these keys, otherwise undefined. */
function exact(v: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const own = Object.keys(v)
  return own.length === keys.length && keys.every((k) => own.includes(k)) ? (v as Record<string, unknown>) : undefined
}

function word<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  if (typeof v !== 'string') return undefined
  const lower = v.toLowerCase()
  return allowed.find((a) => a === lower)
}

/** Text that is not blank, not too long and has no control characters. */
const line =
  (max: number): Reader<string> =>
  (v) =>
    typeof v === 'string' && v.trim() !== '' && v.length <= max && !/\p{Cc}/u.test(v) ? v.trim() : undefined

/** Every item must be valid: one bad item makes the whole list invalid. */
function every<T>(v: unknown, min: number, max: number, read: Reader<T>): T[] | undefined {
  if (!Array.isArray(v) || v.length < min || v.length > max) return undefined
  const out: T[] = []
  for (const item of v) {
    const one = read(item)
    if (one === undefined) return undefined
    out.push(one)
  }
  return out
}

const readPlan: Reader<PlanAnswer> = (v) => {
  const choices = every(exact(v, ['choices'])?.choices, 0, MAX_CHOICES, (item) => {
    const o = exact(item, ['weekday', 'meal', 'recipe'])
    const weekday = word(o?.weekday, WEEKDAYS)
    const meal = word(o?.meal, PLAN_SLOTS)
    const recipe = word(o?.recipe, ALIASES)
    return weekday && meal && recipe ? { weekday, meal, recipe } : undefined
  })
  return choices && { choices }
}

const readRecipe: Reader<RecipeAnswer> = (v) => {
  const o = exact(v, ['title', 'description', 'ingredients', 'steps'])
  const title = line(MAX_TITLE_CHARS)(o?.title)
  const description = line(MAX_LINE_CHARS)(o?.description)
  const ingredients = every(o?.ingredients, MIN_INGREDIENTS, MAX_INGREDIENTS, line(MAX_LINE_CHARS))
  const steps = every(o?.steps, 1, MAX_STEPS, line(MAX_LINE_CHARS))
  return title && description && ingredients && steps ? { title, description, ingredients, steps } : undefined
}

/** From this many meals on, the same recipe for all of them is no plan. */
const MIN_FOR_VARIETY = 3

/** One recipe for every meal, although there was a different one for each. */
function isOneRecipeOnly({ choices }: PlanAnswer, { recipes }: PlanPayload): boolean {
  return choices.length >= MIN_FOR_VARIETY && recipes.length >= choices.length && new Set(choices.map((c) => c.recipe)).size === 1
}

const READERS: { [K in Task]: (v: unknown, input: Tasks[K]['input']) => Tasks[K]['answer'] | undefined } = {
  plan: (v, input) => {
    const plan = readPlan(v)
    return plan && !isOneRecipeOnly(plan, input) ? plan : undefined
  },
  recipe: readRecipe,
}

function json(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

/** The answer to a task, or undefined when it is not exactly valid. `input` is what was asked. */
export function readAnswer<K extends Task>(task: K, raw: string, input: Tasks[K]['input']): Tasks[K]['answer'] | undefined {
  return READERS[task](json(raw), input)
}

/** A name without what nobody sees. It is empty when nothing is left, or when it is too long for the name of a food. */
const foodName: Reader<string> = (v) => {
  if (typeof v !== 'string' || v.trim() === '' || /\p{Cc}/u.test(v)) return undefined
  const name = v.replace(INVISIBLE, '').trim()
  return name.length <= MAX_FOOD_CHARS ? name : ''
}

/**
 * The foods seen in a photo, or undefined when the answer is not exactly valid. Empty lists are valid. A name that is too
 * long is left out by itself: each name is a suggestion that a person looks at, and the others are as good without it.
 */
export function readFoods(raw: string): PhotoFoods | undefined {
  const o = exact(json(raw), ['foods', 'maybe'])
  const names = (v: unknown) => every(v, 0, MAX_FOODS, foodName)?.filter((name) => name !== '')
  const foods = names(o?.foods)
  const maybe = names(o?.maybe)
  return foods && maybe && { foods, maybe }
}

/**
 * A line of a copy. A card has line ends inside a step, so they become spaces here instead of spoiling the whole answer,
 * and characters that show nothing are taken out. An empty text is valid.
 */
const copied =
  (max: number): Reader<string> =>
  (v) => {
    if (typeof v !== 'string' || v.length > max) return undefined
    return v.replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
  }

/** The recipe in a photo, or undefined when the answer is not exactly valid. One without any text is valid: there was none. */
export function readPhotoRecipe(raw: string): PhotoRecipe | undefined {
  const o = exact(json(raw), ['title', 'description', 'ingredients', 'steps'])
  const title = copied(MAX_COPIED_CHARS)(o?.title)
  const description = copied(MAX_COPIED_CHARS)(o?.description)
  const lines = (v: unknown) => every(v, 0, MAX_COPIED_LINES, copied(MAX_COPIED_CHARS))?.filter((l) => l !== '')
  const ingredients = lines(o?.ingredients)
  const steps = lines(o?.steps)
  return title !== undefined && description !== undefined && ingredients && steps ? { title, description, ingredients, steps } : undefined
}

/** How the answer about a photo is read. */
export const PHOTO_READERS: { readonly [K in PhotoTask]: (raw: string) => PhotoAnswers[K] | undefined } = { photo: readFoods, recipe_photo: readPhotoRecipe }
