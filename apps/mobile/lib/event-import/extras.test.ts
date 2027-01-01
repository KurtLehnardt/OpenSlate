/** Suggestions from a document as rows, and saving chores and list items (#183). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Extraction } from '../ai/extract'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'
import { applyExisting, duplicateKey } from './review'
import { addAllLabel, addExtras, countWords, renameExtra, reviewOfSuggestions, selectedExtras, setAllExtras, toggleExtra, undoExtras } from './extras'
import { foundNotes, nothingFoundText } from './service-words'

const FOUND: Extraction = {
  suggestions: [
    { type: 'event', title: 'Concert', start: '2027-03-11T23:30:00', end: null, allDay: false, place: 'Gym', warnings: ['Year assumed: 2027'] },
    { type: 'event', title: 'Book week', start: '2027-03-08T00:00:00', end: '2027-03-12T23:59:59', allDay: true, place: null, warnings: [] },
    { type: 'task', title: 'Return the form', due: '2027-03-05', warnings: [] },
    { type: 'list_item', title: 'Water bottle' },
  ],
  unplaced: [{ title: 'Picnic', reason: 'no date' }],
  dropped: 2,
}

describe('the review of suggestions', () => {
  const review = reviewOfSuggestions(FOUND)

  it('has the usual rows for events, and the days for the duplicate check', () => {
    expect(review.items.map((i) => i.values)).toEqual([
      { title: 'Concert', start_time: '2027-03-11T23:30:00', end_time: '2027-03-12T00:30:00', all_day: false, location: 'Gym' },
      { title: 'Book week', start_time: '2027-03-08T00:00:00', end_time: '2027-03-12T23:59:59', all_day: true, location: null },
    ])
    expect(review.days).toEqual(['2027-03-08', '2027-03-11'])
    expect(review.skipped).toEqual([{ line: 'Picnic', reason: 'no date' }])
    expect(review.extras.map(({ kind, title, due }) => [kind, title, due])).toEqual([['task', 'Return the form', '2027-03-05'], ['list_item', 'Water bottle', null]])
  })

  it('ticks nothing by itself, also not when the duplicate check is done', () => {
    expect([...review.items, ...review.extras].some((i) => i.checked)).toBe(false)
    const checked = applyExisting(review.items, new Set([duplicateKey('concert', '2027-03-11T23:30:00')]))
    expect(checked.map((i) => [i.checked, i.duplicate])).toEqual([[false, true], [false, false]])
  })

  it('ticks a row with a title only', () => {
    const [form] = review.extras
    const ticked = toggleExtra(review.extras, form.id)
    expect(selectedExtras(ticked)).toEqual([{ ...form, checked: true }])
    const emptied = renameExtra(ticked, form.id, ' ')
    expect(selectedExtras(emptied)).toEqual([])
    expect(selectedExtras(toggleExtra(emptied, form.id))).toEqual([])
    expect(selectedExtras(setAllExtras(emptied, true)).map((e) => e.title)).toEqual(['Water bottle'])
  })

  it('counts in words', () => {
    expect(countWords(1, review.extras)).toBe('1 event, 1 chore, 1 list item')
    expect(countWords(2, [])).toBe('2 events')
    expect([addAllLabel(2, 0, false), addAllLabel(0, 0, true), addAllLabel(1, 0, true), addAllLabel(1, 2, true)]).toEqual(['Add 2 events', 'Add', 'Add 1 item', 'Add 3 items'])
    expect(foundNotes('anthropic', { dropped: 1, cut: true }).slice(1)).toEqual(['The text was long, so only its first part was read.', '1 more suggestion could not be used.'])
    expect(foundNotes('anthropic', { dropped: 0, cut: false })).toHaveLength(1)
    expect([0, 1, 2].map((n) => nothingFoundText('anthropic', n))).toEqual([
      'Claude found no events, chores or list items in this.',
      'Claude found 1 item, but it could not be read.',
      'Claude found 2 items, but they could not be read.',
    ])
  })
})

describe('saving and taking back', () => {
  let conn: ReturnType<typeof openNodeConnection>
  let d: Driver
  beforeEach(async () => {
    conn = openNodeConnection()
    d = createDriver(conn, { watchdogMs: false })
    await runMigrations(d)
    await d.exec("INSERT INTO households (id, name) VALUES ('h1', 'Home'); INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Bo', 'child', '#f00')")
  })
  afterEach(() => void conn.close())
  const extras = setAllExtras(reviewOfSuggestions(FOUND).extras, true)
  const to = { householdId: 'h1', memberIds: ['m1'], listId: null }
  const rows = async () => [await d.all('SELECT title, due_date, star_value, assigned_member_id FROM tasks'), await d.all('SELECT name, list_type FROM lists'), await d.all('SELECT text, checked FROM list_items')]

  it('saves a chore without stars for the chosen members, and makes the grocery list when there is none', async () => {
    const refs = await createRepos(d).tx((r) => addExtras(r, extras, to))
    expect(await rows()).toMatchObject([
      [{ title: 'Return the form', due_date: '2027-03-05', star_value: 0, assigned_member_id: 'm1' }],
      [{ name: 'Groceries', list_type: 'shopping' }],
      [{ text: 'Water bottle' }],
    ])
    expect(refs.map((r) => r.kind)).toEqual(['task', 'list', 'list_item'])
    await createRepos(d).tx((r) => undoExtras(r, refs))
    expect(await rows()).toEqual([[], [], []])
  })

  it('saves what is ticked and nothing else, on the chosen list', async () => {
    const repos = createRepos(d)
    const list = await repos.lists.create({ household_id: 'h1', name: 'School', list_type: 'other' })
    expect(await addExtras(repos, setAllExtras(extras, false), to)).toEqual([])
    const refs = await addExtras(repos, extras.filter((e) => e.kind === 'list_item'), { ...to, listId: list.id })
    expect(refs).toEqual([{ kind: 'list_item', id: expect.any(String) }])
    expect(await rows()).toMatchObject([[], [{ name: 'School' }], [{ text: 'Water bottle' }]])
    await undoExtras(repos, refs)
    expect(await rows()).toMatchObject([[], [{ name: 'School' }], []])
  })

  it('keeps the list it made when somebody has put something else on it', async () => {
    const repos = createRepos(d)
    const refs = await addExtras(repos, extras, to)
    await repos.listItems.create({ list_id: refs.find((r) => r.kind === 'list')!.id, text: 'Milk' })
    await undoExtras(repos, refs)
    expect(await rows()).toMatchObject([[], [{ name: 'Groceries' }], [{ text: 'Milk' }]])
  })
})
