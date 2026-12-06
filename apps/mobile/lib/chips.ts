/**
 * Pure helpers behind the chip selectors (task category, recipe tags).
 * No react-native import, so they stay unit-testable under plain node.
 */

/** Longest option a user can add through the '+' chip. */
export const MAX_OPTION_LENGTH = 30

/** Trim and collapse inner whitespace runs to one space. */
function clean(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function keyOf(value: string): string {
  return clean(value).toLowerCase()
}

/** True when two option labels are the same chip (case and edge whitespace ignored). */
export function sameOption(a: string, b: string): boolean {
  return keyOf(a) === keyOf(b)
}

/** Distinct non-empty labels from stored values (first spelling wins), in first-seen order. */
export function distinctOptions(values: ReadonlyArray<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const label = clean(raw)
    const key = label.toLowerCase()
    if (!label || seen.has(key)) continue
    seen.add(key)
    out.push(label)
  }
  return out
}

/**
 * The chips to show, in order: the defaults, then every other option already in
 * use (alphabetical, case-insensitive), then any selected value that is in
 * neither list (so a value saved earlier, or just added, always has a chip).
 * Deduplicated case-insensitively; the first spelling wins, so a stored
 * "chores" shows as the default "Chores".
 */
export function mergeOptions(
  defaults: readonly string[],
  existing: ReadonlyArray<string | null | undefined>,
  selected: ReadonlyArray<string | null | undefined> = [],
): string[] {
  const out = distinctOptions(defaults)
  const seen = new Set(out.map((o) => o.toLowerCase()))
  const extras = distinctOptions(existing)
    .filter((o) => !seen.has(o.toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
  for (const o of extras) {
    seen.add(o.toLowerCase())
    out.push(o)
  }
  for (const o of distinctOptions(selected)) {
    if (seen.has(o.toLowerCase())) continue
    seen.add(o.toLowerCase())
    out.push(o)
  }
  return out
}

export type NewOptionResult =
  | { ok: true; value: string }
  | { ok: false; reason: 'empty' | 'too-long' }
  /** Already a chip: `value` is its existing spelling, so the caller can select it. */
  | { ok: false; reason: 'duplicate'; value: string }

/** Validate text typed into the '+' chip against the chips already shown. */
export function normalizeNewOption(
  input: string,
  existing: readonly string[],
  maxLength: number = MAX_OPTION_LENGTH,
): NewOptionResult {
  const value = clean(input)
  if (!value) return { ok: false, reason: 'empty' }
  if (value.length > maxLength) return { ok: false, reason: 'too-long' }
  const match = existing.find((o) => sameOption(o, value))
  if (match !== undefined) return { ok: false, reason: 'duplicate', value: clean(match) }
  return { ok: true, value }
}

/** Next selection after tapping `option`: single mode toggles one value, multi toggles membership. */
export function toggleOption(
  selected: readonly string[],
  option: string,
  multi: boolean,
): string[] {
  const isOn = selected.some((s) => sameOption(s, option))
  if (!multi) return isOn ? [] : [option]
  return isOn ? selected.filter((s) => !sameOption(s, option)) : [...selected, option]
}

/** `selected` plus `option` (no-op if already there); single mode replaces. */
export function selectOption(
  selected: readonly string[],
  option: string,
  multi: boolean,
): string[] {
  if (selected.some((s) => sameOption(s, option))) return [...selected]
  return multi ? [...selected, option] : [option]
}

/** Chip spelling for `value`: the matching option's own spelling, else the cleaned value. */
export function canonicalOption(value: string, options: readonly string[]): string {
  const match = options.find((o) => sameOption(o, value))
  return clean(match ?? value)
}

/** Every selected value in its chip spelling, with case-insensitive duplicates dropped. */
export function canonicalizeSelection(
  selected: readonly string[],
  options: readonly string[],
): string[] {
  return distinctOptions(selected.map((s) => canonicalOption(s, options)))
}

/**
 * What the '+' input text means: multi-select splits on commas and newlines
 * (so a pasted "dinner, quick" becomes two tags); single-select keeps the
 * whole text as one label. Cleaned, empties dropped, case-insensitive dedupe.
 */
export function parseNewOptions(input: string, multi: boolean): string[] {
  return distinctOptions(multi ? input.split(/[,\n]/) : [input])
}

export interface CommitResult {
  /** The selection after committing (unchanged when `error` is set). */
  selected: string[]
  /** Labels that were not chips yet, so the caller can keep showing them. */
  added: string[]
  error: 'empty' | 'too-long' | null
}

/**
 * Apply text typed into the '+' input: new labels are added and selected,
 * labels that already exist are just selected (in their existing spelling).
 * All or nothing: any empty or too-long label rejects the whole input. Used by
 * the Add button and by Save, so a draft still in the box is not lost.
 */
export function commitNewOptions(
  input: string,
  options: readonly string[],
  selected: readonly string[],
  multi: boolean,
  maxLength: number = MAX_OPTION_LENGTH,
): CommitResult {
  const unchanged = (error: 'empty' | 'too-long'): CommitResult => ({ selected: [...selected], added: [], error })
  const parts = parseNewOptions(input, multi)
  if (parts.length === 0) return unchanged('empty')
  const known = [...options]
  const added: string[] = []
  let next = [...selected]
  for (const part of parts) {
    const result = normalizeNewOption(part, known, maxLength)
    if (result.ok) {
      known.push(result.value)
      added.push(result.value)
      next = selectOption(next, result.value, multi)
    } else if (result.reason === 'duplicate') {
      next = selectOption(next, result.value, multi)
    } else {
      return unchanged(result.reason)
    }
  }
  return { selected: next, added, error: null }
}

export const DEFAULT_TASK_CATEGORIES = [
  'Chores',
  'School',
  'Home',
  'Pets',
  'Errands',
  'Health',
  'Outdoors',
  'Kitchen',
] as const

export const DEFAULT_RECIPE_TAGS = [
  'Breakfast',
  'Lunch',
  'Dinner',
  'Snack',
  'Dessert',
  'Quick',
  'Vegetarian',
  'Vegan',
  'Gluten-free',
  'Kid-friendly',
  'Healthy',
  'Comfort food',
  'Slow cooker',
  'Grill',
] as const
