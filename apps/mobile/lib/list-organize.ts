/**
 * "Organize" for a shopping list (#251): merges the duplicate items and sorts
 * the rest by grocery category.
 *
 * Household sync keeps the newer version of a whole row, so every row written
 * here can cost a check mark that somebody made on it offline. A plan therefore
 * writes only what has to change, and a tidy list has an empty plan.
 *
 * DUPLICATES are lines of the same words: capitals, spaces and singular or
 * plural do not count, everything else does, marks on letters too ("bò" and "bơ"
 * are two foods), and there are no synonyms. Amounts:
 *  - no line has a number: one of them stays;
 *  - counts add up, and a line without a number counts as one ("2 milk" and "milk": "3 milk");
 *  - the same unit adds up ("1 lb apples" and "2 lb apples"); another unit, or none, stays apart;
 *  - a number that may not be a count ("6 pack beer", "2-3 limes", "1 can opener") is never merged.
 * CHECK MARKS: a checked line goes in favour of an unchecked one when it has no
 * number of its own, or the same one. Checked lines merge among themselves.
 * SECTIONS: lines in one section and lines in none merge, into that section.
 * Different sections are left alone.
 * WHICH ROW STAYS: always the one with the lowest id, which takes the words,
 * check mark and section the line is to have, and the place of the first of
 * them. Two devices that organize before they have synced see different orders,
 * numbers and check marks; if they chose by those, each could delete the row the
 * other kept. By id, a row only ever goes in favour of a lower one.
 *
 * SORTING is by category (./list-categories.ts), and keeps the order within
 * one. In a list with sections it is within each section.
 */
import { canonicalUnit, formatQuantity, parseIngredientLine, singularizeWord, type CanonicalUnit } from '@skylite/shared'
import type { Repos } from './db/repos/types'
import { CATEGORIES, categoryOf } from './list-categories'
import { sectionOf } from './list-sections'
import { isShoppingList } from './list-types'

interface Item {
  id: string
  text: string
  checked: boolean
  section_id?: string | null
}

export interface OrganizePlan {
  /** Rows to delete. */
  removals: string[]
  /** What the rows that stay have to say, where it is not what they say now. */
  updates: { id: string; text?: string; checked?: boolean; section_id?: string | null }[]
  /** For each section (or the whole list) that is out of order: the ids of what stays, in their new order. */
  orders: string[][]
  /** How many items those are. */
  sorted: number
  /** For the question: the lines that become one, and that one. */
  merges: { from: string[]; to: string }[]
  sectioned: boolean
}

// ---------------------------------------------------------------------------
// One line

interface Line {
  /** null: no number. */
  quantity: number | null
  unit: CanonicalUnit | null
  /** The unit as typed: "pounds", "tin". */
  word: string | null
  /** What is counted, as typed; the whole line when there is no amount. */
  name: string
  /** With the unit, what makes two lines the same; null: this line is never merged. */
  key: string | null
  /** "of" after the amount, kept in a sum. */
  of: boolean
}

/** A count or measure written in digits ("2", "1.5", "1 1/2", "½"), perhaps "x", and what follows. "50/50" is none. */
const AMOUNT = /^((?:\d+ )?[1-7]\/[2-8]|(?:\d+ ?)?[¼-¾⅐-⅞]|\d+(?:[.,]\d+)?)( ?[x×] | ?)([^ ].*)$/i
/** "eggs x2" */
const TIMES = /^(.*\S) [x×] ?(\d+)$/i
/** A number of its own: not the 2 of "2%", "B12" or "7up". */
const NUMBER = /(?<![\p{L}\d.,])(?:\d+(?:[.,]\d+)?(?![\p{L}\d%]|[.,]\d)|[¼-¾⅐-⅞])/u
/** Names that begin with a number. */
const NUMBERED_NAMES = /^(?:7[ -]up|3 musketeers|5 gum|9 lives|5 alive)\b/i
/** After a number, before another word, these say what kind it is, not how many: "2 percent milk", "2 ply tissue". */
const KINDS = new Set(
  'percent pct calorie ply inch in cm mm ft foot count ct pk meat cheese grain bean spice seed berry day hour minute year month week way star layer step tier speed watt volt amp gauge roll sheet size color colour ring hole subject spf season alarm'.split(' ')
)
/**
 * Containers and tools. Where one follows a unit, the number may be a size or
 * the unit part of a name ("16 oz cups", "1 can opener", "1 pound cake").
 */
const NOT_MEASURED = new Set(
  'bag baggie bottle bowl box bucket can canister carton case container crate cup dish glass jar jug lid mug pan pitcher plate pot sack tin tray tub tumbler band blender blower bracket brush cake cam clamp clip crusher cutter dispenser fork grater holder knife lamp light opener peeler press puzzle rack scoop sheet shirt spoon string toaster'.split(' ')
)
/** Words for an amount that are no unit of the shared parser: "1 loaf bread", "1 pair socks". */
const MANY: Record<string, string> = { loaf: 'loaves', tube: 'tubes', roll: 'rolls', case: 'cases', carton: 'cartons', tub: 'tubs', pair: 'pairs' }
/** Units that are written the same for one and for more. */
const INVARIABLE = new Set(['g', 'kg', 'ml', 'l', 'oz', 'lb', 'tsp', 'tbsp', 'fl oz'])
/** As a single word, the singular of these is another thing: "pepper" and "peppers". */
const OTHER_WHEN_PLURAL = new Set(['peppers', 'greens', 'glasses'])

/**
 * The words of a name with capitals and plurals taken out. Punctuation stays, and
 * so do the marks on letters: they may say something.
 */
function nameKey(name: string): string {
  // NFKC: one letter typed two ways is the same letter.
  const words = name.normalize('NFKC').toLowerCase().replace(/’/g, "'").split(' ')
  if (words.length === 1 && OTHER_WHEN_PLURAL.has(words[0])) return words[0]
  return words.map(singularizeWord).join(' ')
}
const isPlural = (name: string) => {
  const last = name.toLowerCase().split(' ').pop()!
  return singularizeWord(last) !== last
}

function readLine(text: string): Line {
  const clean = text.replace(/\s+/g, ' ').trim()
  const plain = (key: string | null): Line => ({ quantity: null, unit: null, word: null, name: clean, key, of: false })
  const counted = (quantity: number, unit: CanonicalUnit | null, name: string, word: string | null = null, of = false): Line => {
    // Another number in what is counted ("1 lb 4 oz beef", "2 to 3 limes"): not a simple amount.
    if (!/^(?:\p{L}|\d+(?:\.\d+)?%)/u.test(name) || NUMBER.test(name)) return plain(null)
    return { quantity, unit, word, name, key: nameKey(name), of }
  }
  if (NUMBERED_NAMES.test(clean)) return plain(nameKey(clean))

  const times = TIMES.exec(clean)
  if (times) return counted(Number(times[2]), null, times[1])

  const amount = AMOUNT.exec(clean)
  if (amount) {
    const [, digits, gap, rest] = amount
    // The shared parser's reading of the number alone: fractions, "1,5".
    const { quantity } = parseIngredientLine(`${digits} x`)
    const [, word, after] = /^(fl oz|[a-z]+)\.? (.+)$/i.exec(rest) ?? []
    const unit = word ? canonicalUnit(word) : null
    if (quantity !== null && unit) {
      // "6 pack", "2 liter": a size, not a number of packs or litres. "5 lb bag": a size too.
      const size = quantity > 1 && !INVARIABLE.has(word.toLowerCase()) && !/s$/i.test(word)
      const what = after.replace(/^of /i, '')
      const [first, second] = what.split(' ')
      const thing = what.toLowerCase().split(/[^\p{L}]+/u).some((w) => NOT_MEASURED.has(singularizeWord(w)))
      if (size || thing || (second && canonicalUnit(first))) return plain(null)
      return counted(quantity, unit, what, word, what !== after)
    }
    if (quantity !== null && gap !== '') {
      const [first, second] = rest.toLowerCase().split(' ')
      // Nobody counts hundreds of a thing: "409 cleaner", "1000 island dressing".
      if (quantity >= 100 || (second && KINDS.has(first))) return plain(null)
      return counted(quantity, null, rest)
    }
  }
  // Another kind of number ("two", "a dozen", "2-3", "paper towels 2") is left as it is.
  return plain(parseIngredientLine(clean).quantity !== null || NUMBER.test(clean) ? null : nameKey(clean))
}

// ---------------------------------------------------------------------------
// Merging

interface Entry<I extends Item> {
  item: I
  line: Line
  /** The id of the section it shows in. */
  place: string | null
  /** Where in the list it shows: its own index, or that of the first line merged into it. */
  slot: number
  /** What it says when the plan is done. */
  text: string
}

/**
 * The unit of a sum, as the first of the lines has it typed, in the number the
 * sum needs: "1 pound" and "1 pound" are "2 pounds", "1 lb" and "2 lb" "3 lb".
 */
function unitWord(entries: readonly Entry<Item>[], quantity: number, standard: string): string {
  const typed = entries.flatMap((e) => e.line.word ?? [])
  const [first] = typed
  if (quantity <= 1) return typed.find((w) => !/s$/i.test(w)) ?? first
  if (INVARIABLE.has(first.toLowerCase())) return first
  const many = typed.find((w) => /s$/i.test(w)) ?? `${first}${/(?:x|ch|sh)$/i.test(first) ? 'es' : 's'}`
  // "c" has no plural of its own: the usual word then.
  return canonicalUnit(many) === entries[0].line.unit ? many : standard
}

/** "loaf bread" as more than one: "loaves bread". */
const inNumber = (name: string, quantity: number) =>
  quantity > 1 ? name.replace(/^(\p{L}+)(?= )/u, (word) => {
    const many = MANY[word.toLowerCase()]
    return many ? word[0] + many.slice(1) : word
  }) : name

/** "3 lb apples", or null when it cannot be written so that it reads back as the same thing. */
function sumText(entries: readonly Entry<Item>[], name: string): { text: string; quantity: number } | null {
  const { unit, key } = entries[0].line
  // A line without a number is one. Several of them are one entry typed twice.
  const bare = entries.some((e) => e.line.quantity === null) ? 1 : 0
  const quantity = entries.reduce((sum, e) => sum + (e.line.quantity ?? 0), bare)
  const of = entries.some((e) => e.line.of) ? 'of ' : ''
  // "1 1/2 cups": the number, and the unit's usual word.
  const [, number, standard] = /^(.*?)(?: (fl oz|[a-z]+))?$/.exec(formatQuantity(quantity, unit))!
  const head = unit ? `${number} ${unitWord(entries, quantity, standard)}` : number
  const text = `${head} ${of}${unit ? name : inNumber(name, quantity)}`
  const back = readLine(text)
  const same = back.key === key && back.unit === unit && back.quantity !== null && Math.abs(back.quantity - quantity) < 1e-9
  return same ? { text, quantity } : null
}

/** The line that stays: by id, which every device has the same. */
const lowest = <I extends Item>(entries: readonly Entry<I>[]) => entries.reduce((a, e) => (e.item.id < a.item.id ? e : a))

/** What one line for `entries` (same name, unit and check mark) says. null: they cannot be added up. */
function combined(entries: readonly Entry<Item>[]): { text: string; quantity: number | null } | null {
  if (entries.length === 1) return { text: entries[0].item.text, quantity: entries[0].line.quantity }
  const plural = entries.find((e) => isPlural(e.line.name))
  // No numbers: the words of the first line, or of the first plural one.
  if (entries.every((e) => e.line.quantity === null)) return { text: (plural ?? entries[0]).item.text, quantity: null }
  return sumText(entries, (plural ?? entries[0]).line.name)
}

/** Splits one name's lines into those that may merge: one section with the lines of none, or else each place alone. */
function clusters<I extends Item>(entries: readonly Entry<I>[]): Entry<I>[][] {
  const places = [...new Set(entries.flatMap((e) => (e.place === null ? [] : [e.place])))]
  const unchecked = entries.filter((e) => !e.item.checked)
  // A checked line's section does not take an unchecked line: that one is still to buy, where it is.
  if (places.length === 1 && (unchecked.length === 0 || unchecked.some((e) => e.place === places[0]))) return [[...entries]]
  return [null, ...places].map((place) => entries.filter((e) => e.place === place))
}

function mergeCluster<I extends Item>(cluster: readonly Entry<I>[], plan: OrganizePlan): void {
  const home = cluster.find((e) => e.place !== null)?.place ?? null
  const unchecked = cluster.filter((e) => !e.item.checked)
  const checked = cluster.filter((e) => e.item.checked)
  const open = unchecked.length > 0 ? combined(unchecked) : null
  const done = checked.length > 0 ? combined(checked) : null
  // The checked ones say nothing the unchecked line does not.
  const absorbed = !!open && !!done && (done.quantity === null || done.quantity === open.quantity)

  for (const [merged, entries, isChecked] of [
    [open, absorbed ? cluster : unchecked, false],
    [done, absorbed ? [] : checked, true],
  ] as const) {
    if (!merged || entries.length < 2) continue
    const { text } = merged
    const keeper = lowest(entries)
    const at = entries.some((e) => e.place === home) ? home : keeper.place
    const patch = {
      ...(text !== keeper.item.text && { text }),
      ...(keeper.item.checked !== isChecked && { checked: isChecked }),
      ...(keeper.place !== at && { section_id: at }),
    }
    if (Object.keys(patch).length > 0) plan.updates.push({ id: keeper.item.id, ...patch })
    keeper.slot = entries.find((e) => e.place === at && e.item.checked === isChecked)!.slot
    keeper.place = at
    keeper.text = text
    plan.removals.push(...entries.filter((e) => e !== keeper).map((e) => e.item.id))
    plan.merges.push({ from: entries.map((e) => (e.item.checked && !isChecked ? `“${e.item.text}” (checked)` : `“${e.item.text}”`)), to: text })
  }
}

// ---------------------------------------------------------------------------
// The plan

/** `items` in the order of the list, `sections` as the repository returns them. */
export function planOrganize(sections: readonly { id: string; name: string }[], items: readonly Item[]): OrganizePlan {
  const plan: OrganizePlan = { removals: [], updates: [], orders: [], sorted: 0, merges: [], sectioned: sections.length > 0 }
  const entries = items.map((item, slot) => ({ item, line: readLine(item.text), place: sectionOf(item, sections)?.id ?? null, slot, text: item.text }))

  const same = new Map<string, typeof entries>()
  for (const e of entries) {
    if (e.line.key === null || e.line.key === '') continue
    const key = `${e.line.unit} ${e.line.key}`
    same.set(key, [...(same.get(key) ?? []), e])
  }
  for (const group of same.values()) for (const cluster of clusters(group)) mergeCluster(cluster, plan)

  const gone = new Set(plan.removals)
  const left = entries.filter((e) => !gone.has(e.item.id))
  const aisle = (e: (typeof entries)[number]) => CATEGORIES.indexOf(categoryOf(e.text))
  for (const place of [null, ...sections.map((s) => s.id)]) {
    const own = left.filter((e) => e.place === place)
    // As it looks with the merged lines where the first of each was.
    const merged = [...own].sort((a, b) => a.slot - b.slot)
    // Array.sort is stable: within a category the order stays.
    const sorted = [...merged].sort((a, b) => aisle(a) - aisle(b))
    if (sorted.every((e, i) => e === own[i])) continue
    plan.orders.push(sorted.map((e) => e.item.id))
    // A line that only moves up to where the one merged into it was is not sorting.
    if (sorted.some((e, i) => e !== merged[i])) plan.sorted += own.length
  }
  return plan
}

// ---------------------------------------------------------------------------
// What is said

/** The question names this many of the merged lines, and counts the rest: there is no Undo. */
const NAMED = 3

const duplicates = (n: number) => `${n} ${n === 1 ? 'duplicate' : 'duplicates'}`

export function organizePrompt(plan: OrganizePlan): { title: string; message: string; nothing: boolean } {
  const { removals, sorted, merges, sectioned } = plan
  if (removals.length === 0 && sorted === 0) {
    return { title: 'Nothing to organize', message: 'No duplicates to merge, and the items are already in order.', nothing: true }
  }
  const merge = removals.length > 0 ? `Merge ${duplicates(removals.length)}` : ''
  const sort = sorted > 0 ? `sort ${sorted} items by category${sectioned ? ', each within its section' : ''}` : ''
  const what = [merge, sort].filter(Boolean).join(' and ')
  const lines = merges.slice(0, NAMED).map((m) => `${m.from.slice(0, -1).join(', ')} and ${m.from[m.from.length - 1]} become “${m.to}”`)
  if (merges.length > NAMED) lines.push(`and ${merges.length - NAMED} more`)
  const named = lines.length > 0 ? `\n\n${lines.join('\n')}` : ''
  return { title: 'Organize list', message: `${what[0].toUpperCase()}${what.slice(1)}?${named}`, nothing: false }
}

/** Said after it is done. */
export function organizeNotice(plan: OrganizePlan): string {
  const merged = plan.removals.length > 0 ? `Merged ${duplicates(plan.removals.length)}` : ''
  const sorted = plan.sorted > 0 ? 'sorted the list' : ''
  const what = [merged, sorted].filter(Boolean).join(' and ')
  return what ? `${what[0].toUpperCase()}${what.slice(1)}` : 'Nothing to organize'
}

// ---------------------------------------------------------------------------
// On the database

/** From the rows as they are now. A list that is gone, or not for shopping, has nothing to do. */
async function planFor(r: Repos, listId: string): Promise<OrganizePlan> {
  const list = await r.lists.get(listId)
  if (!list || !isShoppingList(list)) return planOrganize([], [])
  return planOrganize(await r.listSections.list(listId), await r.listItems.list(listId))
}

export function previewOrganize(repos: Repos, listId: string): Promise<OrganizePlan> {
  return repos.tx((r) => planFor(r, listId))
}

/**
 * Does `asked`, the plan the question was about, all or nothing. When the list
 * has changed so that something else would happen now, nothing is written, and
 * `done` is false: the caller asks again with the new plan.
 */
export function organizeList(repos: Repos, listId: string, asked: OrganizePlan): Promise<{ done: boolean; plan: OrganizePlan }> {
  return repos.tx(async (r) => {
    const plan = await planFor(r, listId)
    // The plans, not the question: two different ones can be put in the same words.
    if (JSON.stringify(plan) !== JSON.stringify(asked)) return { done: false, plan }
    for (const id of plan.removals) await r.listItems.remove(id)
    for (const { id, ...patch } of plan.updates) await r.listItems.update(id, patch)
    for (const ids of plan.orders) await r.listItems.reorder(listId, ids, { fewest: true })
    return { done: true, plan }
  })
}
