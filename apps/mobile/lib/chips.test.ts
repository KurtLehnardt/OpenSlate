import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RECIPE_TAGS,
  DEFAULT_TASK_CATEGORIES,
  MAX_OPTION_LENGTH,
  canonicalOption,
  canonicalizeSelection,
  commitNewOptions,
  parseNewOptions,
  distinctOptions,
  mergeOptions,
  normalizeNewOption,
  sameOption,
  selectOption,
  toggleOption,
} from './chips'

describe('distinctOptions', () => {
  it('drops empties, nullish and case-insensitive duplicates, first spelling wins', () => {
    expect(distinctOptions([' Pets ', 'pets', '', '  ', null, undefined, 'Garden'])).toEqual(['Pets', 'Garden'])
  })
})

describe('mergeOptions', () => {
  it('keeps defaults first, then existing alphabetically', () => {
    expect(mergeOptions(['B', 'A'], ['zeta', 'Alpha'])).toEqual(['B', 'A', 'Alpha', 'zeta'])
  })
  it('dedupes case-insensitively and trims; default spelling wins', () => {
    expect(mergeOptions(['Chores'], [' chores ', 'CHORES', 'Garden'])).toEqual(['Chores', 'Garden'])
  })
  it('appends a selected value missing from both lists, once', () => {
    expect(mergeOptions(['A'], ['B'], ['Custom', 'custom', 'a'])).toEqual(['A', 'B', 'Custom'])
  })
  it('handles empty inputs', () => {
    expect(mergeOptions([], [], [])).toEqual([])
    expect(mergeOptions(['A'], [], undefined)).toEqual(['A'])
  })
  it('does not mutate its inputs', () => {
    const defaults = ['B', 'A']
    mergeOptions(defaults, ['c'], ['d'])
    expect(defaults).toEqual(['B', 'A'])
  })
  it('ships duplicate-free default lists', () => {
    expect(distinctOptions(DEFAULT_TASK_CATEGORIES)).toHaveLength(DEFAULT_TASK_CATEGORIES.length)
    expect(distinctOptions(DEFAULT_RECIPE_TAGS)).toHaveLength(DEFAULT_RECIPE_TAGS.length)
  })
})

describe('normalizeNewOption', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeNewOption('  Date   night ', [])).toEqual({ ok: true, value: 'Date night' })
  })
  it('rejects empty and whitespace-only', () => {
    expect(normalizeNewOption('', [])).toEqual({ ok: false, reason: 'empty' })
    expect(normalizeNewOption('   ', [])).toEqual({ ok: false, reason: 'empty' })
  })
  it('rejects over the max length but accepts exactly the max', () => {
    expect(normalizeNewOption('x'.repeat(MAX_OPTION_LENGTH + 1), [])).toEqual({ ok: false, reason: 'too-long' })
    expect(normalizeNewOption('x'.repeat(MAX_OPTION_LENGTH), []).ok).toBe(true)
    expect(normalizeNewOption('abcdef', [], 5)).toEqual({ ok: false, reason: 'too-long' })
  })
  it('flags case-insensitive duplicates and returns the existing spelling', () => {
    expect(normalizeNewOption(' school ', ['Chores', 'School'])).toEqual({
      ok: false,
      reason: 'duplicate',
      value: 'School',
    })
  })
})

describe('sameOption', () => {
  it('ignores case and edge whitespace', () => {
    expect(sameOption(' Pets', 'pets ')).toBe(true)
    expect(sameOption('Pets', 'Pet')).toBe(false)
  })
})

describe('toggleOption', () => {
  it('single: select, switch, tap again to clear', () => {
    expect(toggleOption([], 'A', false)).toEqual(['A'])
    expect(toggleOption(['A'], 'B', false)).toEqual(['B'])
    expect(toggleOption(['A'], 'a', false)).toEqual([])
  })
  it('multi: add and remove', () => {
    expect(toggleOption(['A'], 'B', true)).toEqual(['A', 'B'])
    expect(toggleOption(['A', 'B'], 'a', true)).toEqual(['B'])
  })
})

describe('selectOption', () => {
  it('is idempotent', () => {
    expect(selectOption(['A'], 'a', true)).toEqual(['A'])
    expect(selectOption(['A'], 'a', false)).toEqual(['A'])
  })
  it('adds in multi, replaces in single', () => {
    expect(selectOption(['A'], 'B', true)).toEqual(['A', 'B'])
    expect(selectOption(['A'], 'B', false)).toEqual(['B'])
  })
})

describe('canonicalOption / canonicalizeSelection', () => {
  const options = ['Chores', 'School', 'Dinner']
  it('uses the chip spelling so chores and Chores never diverge', () => {
    expect(canonicalOption('chores', options)).toBe('Chores')
    expect(canonicalOption('  CHORES ', options)).toBe('Chores')
    expect(canonicalOption('  Garden  ', options)).toBe('Garden')
  })
  it('canonicalizes a selection and drops duplicates', () => {
    expect(canonicalizeSelection(['dinner', 'Dinner', 'quick'], options)).toEqual(['Dinner', 'quick'])
    expect(canonicalizeSelection([], options)).toEqual([])
  })
})

describe('parseNewOptions', () => {
  it('multi splits on commas and newlines, trims, dedupes', () => {
    expect(parseNewOptions('dinner, quick,, Quick \n vegan', true)).toEqual(['dinner', 'quick', 'vegan'])
  })
  it('single keeps the text whole', () => {
    expect(parseNewOptions(' Arts, crafts ', false)).toEqual(['Arts, crafts'])
    expect(parseNewOptions('   ', false)).toEqual([])
  })
})

describe('commitNewOptions', () => {
  const options = ['Chores', 'Dinner']
  it('adds and selects a new label (single replaces)', () => {
    expect(commitNewOptions('Garden', options, ['Chores'], false)).toEqual({
      selected: ['Garden'],
      added: ['Garden'],
      error: null,
    })
  })
  it('selects an existing label in its own spelling without adding it', () => {
    expect(commitNewOptions('dinner', options, [], true)).toEqual({ selected: ['Dinner'], added: [], error: null })
  })
  it('splits pasted tags: new ones added, existing ones selected, no duplicates', () => {
    expect(commitNewOptions('dinner, quick, Quick', options, ['Chores'], true)).toEqual({
      selected: ['Chores', 'Dinner', 'quick'],
      added: ['quick'],
      error: null,
    })
  })
  it('empty draft is an error and leaves the selection alone', () => {
    expect(commitNewOptions('  ', options, ['Chores'], true)).toEqual({ selected: ['Chores'], added: [], error: 'empty' })
  })
  it('too-long is all or nothing', () => {
    const long = 'x'.repeat(MAX_OPTION_LENGTH + 1)
    expect(commitNewOptions(`ok, ${long}`, options, [], true)).toEqual({ selected: [], added: [], error: 'too-long' })
  })
})
