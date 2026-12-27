/**
 * "Organize" for a shopping list (#251): merges the duplicate items and sorts
 * the rest by grocery category.
 *
 * Household sync keeps the newer version of a whole row, so every row written
 * here can cost a check mark that somebody made on it offline. A plan therefore
 * writes only what has to change, and a tidy list has an empty plan.
 *
 * DUPLICATES are lines of the same words: capitals, spaces, accents and singular
 * or plural do not count, everything else does (no synonyms, so that no typed
 * word goes away). Amounts:
 *  - no line has a number: one of them stays;
 *  - counts add up, and a line without a number counts as one ("2 milk" and "milk": "3 milk");
 *  - the same unit adds up ("1 lb apples" and "2 lb apples"); another unit, or none, stays apart;
 *  - a number that cannot be read for sure ("6 pack beer", "2-3 limes") is never merged.
 * CHECK MARKS: a checked line goes in favour of an unchecked one when it has no
 * number of its own, or the same one. Checked lines merge among themselves.
 * SECTIONS: lines in one section and lines in none merge, and the section's
 * stays. Different sections are left alone.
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
  /** Rows that take a new text: a sum. */
  updates: { id: string; text: string }[]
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
  'percent pct calorie ply inch in cm mm ft foot count ct pk meat cheese grain bean spice seed berry day hour minute year month week way star layer step tier speed watt volt amp gauge roll sheet size color colour'.split(' ')
)
/** Units that are written the same for one and for more. */
const INVARIABLE = new Set(['g', 'kg', 'ml', 'l', 'oz', 'lb', 'tsp', 'tbsp', 'fl oz'])
/** As a single word, the singular of these is another thing: "pepper" and "peppers". */
const OTHER_WHEN_PLURAL = new Set(['peppers', 'greens', 'glasses'])

/** The words of a name with capitals, accents and plurals taken out. Punctuation stays: it may say something. */
function nameKey(name: string): string {
  const words = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/’/g, "'").split(' ')
  if (words.length === 1 && OTHER_WHEN_PLURAL.has(words[0])) return words[0]
  return words.map(singularizeWord).join(' ')
}
const isPlural = (name: string) => {
  const last = name.toLowerCase().split(' ').pop()!
  return singularizeWord(last) !== last
}

function readLine(text: string): Line {
  const clean = text.replace(/\s+/g, ' ').trim()
  const plain = (key: string | null): Line => ({ quantity: null, unit: null, name: clean, key, of: false })
  const counted = (quantity: number, unit: CanonicalUnit | null, name: string, of = false): Line => {
    // Another number in what is counted ("1 lb 4 oz beef", "2 to 3 limes"): not a simple amount.
    if (!/^(?:\p{L}|\d+(?:\.\d+)?%)/u.test(name) || NUMBER.test(name)) return plain(null)
    return { quantity, unit, name, key: nameKey(name), of }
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
      const [first, second] = after.replace(/^of /i, '').split(' ')
      if (size || (second && canonicalUnit(first))) return plain(null)
      return counted(quantity, unit, after.replace(/^of /i, ''), /^of /i.test(after))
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
}

/** "3 lb apples", or null when it cannot be written so that it reads back as the same thing. */
function sumText(entries: readonly Entry<Item>[], name: string): { text: string; quantity: number } | null {
  const { unit, key } = entries[0].line
  // A line without a number is one. Several of them are one entry typed twice.
  const bare = entries.some((e) => e.line.quantity === null) ? 1 : 0
  const quantity = entries.reduce((sum, e) => sum + (e.line.quantity ?? 0), bare)
  const of = entries.some((e) => e.line.of) ? 'of ' : ''
  const text = `${formatQuantity(quantity, unit)} ${of}${name}`
  const back = readLine(text)
  const same = back.key === key && back.unit === unit && back.quantity !== null && Math.abs(back.quantity - quantity) < 1e-9
  return same ? { text, quantity } : null
}

/**
 * One line for `entries` (same name, unit and check mark), kept in `home` when a
 * line of it is there. null: they cannot be added up.
 */
function mergeInto<I extends Item>(entries: readonly Entry<I>[], home: string | null) {
  const atHome = entries.filter((e) => e.place === home)
  const stay = atHome.length > 0 ? atHome : entries
  const plural = (list: readonly Entry<I>[]) => list.find((e) => isPlural(e.line.name))
  if (entries.length === 1 || entries.every((e) => e.line.quantity === null)) {
    const keeper = plural(stay) ?? stay[0]
    return { keeper, text: keeper.item.text, quantity: keeper.line.quantity }
  }
  const name = (plural(entries) ?? entries[0]).line.name
  const sum = sumText(entries, name)
  if (!sum) return null
  // The line with the most stays. If another device changes it before it has this, its old version wins the row
  // while the others stay deleted: so the less they held, the less goes with them.
  const most = stay.reduce((best, e) => ((e.line.quantity ?? 0) > (best.line.quantity ?? 0) ? e : best))
  return { keeper: most, ...sum }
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
  const open = unchecked.length > 0 ? mergeInto(unchecked, home) : null
  const done = checked.length > 0 ? mergeInto(checked, home) : null
  // The checked ones say nothing the unchecked line does not.
  const absorbed = !!open && !!done && (done.quantity === null || done.quantity === open.quantity)

  for (const [merged, entries] of [
    [open, absorbed ? cluster : unchecked],
    [done, absorbed ? [] : checked],
  ] as const) {
    if (!merged || entries.length < 2) continue
    const { keeper, text } = merged
    if (text !== keeper.item.text) plan.updates.push({ id: keeper.item.id, text })
    plan.removals.push(...entries.filter((e) => e !== keeper).map((e) => e.item.id))
    plan.merges.push({ from: entries.map((e) => (e.item.checked && !keeper.item.checked ? `“${e.item.text}” (checked)` : `“${e.item.text}”`)), to: text })
  }
}

// ---------------------------------------------------------------------------
// The plan

/** `items` in the order of the list, `sections` as the repository returns them. */
export function planOrganize(sections: readonly { id: string; name: string }[], items: readonly Item[]): OrganizePlan {
  const plan: OrganizePlan = { removals: [], updates: [], orders: [], sorted: 0, merges: [], sectioned: sections.length > 0 }
  const entries = items.map((item) => ({ item, line: readLine(item.text), place: sectionOf(item, sections)?.id ?? null }))

  const same = new Map<string, typeof entries>()
  for (const e of entries) {
    if (e.line.key === null || e.line.key === '') continue
    const key = `${e.line.unit} ${e.line.key}`
    same.set(key, [...(same.get(key) ?? []), e])
  }
  for (const group of same.values()) for (const cluster of clusters(group)) mergeCluster(cluster, plan)

  const gone = new Set(plan.removals)
  const left = entries.filter((e) => !gone.has(e.item.id))
  const aisle = (e: (typeof entries)[number]) => CATEGORIES.indexOf(categoryOf(e.item.text))
  for (const place of [null, ...sections.map((s) => s.id)]) {
    const own = left.filter((e) => e.place === place)
    // Array.sort is stable: within a category the order stays.
    const sorted = [...own].sort((a, b) => aisle(a) - aisle(b))
    if (sorted.every((e, i) => e === own[i])) continue
    plan.orders.push(sorted.map((e) => e.item.id))
    plan.sorted += own.length
  }
  return plan
}

// ---------------------------------------------------------------------------
// What is said

/** More merged lines than this are only counted in the question. */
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
  const named =
    merges.length > 0 && merges.length <= NAMED
      ? `\n\n${merges.map((m) => `${m.from.slice(0, -1).join(', ')} and ${m.from[m.from.length - 1]} become “${m.to}”`).join('\n')}`
      : ''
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
 * Does what `asked` (the message of organizePrompt) said, all or nothing. When
 * the list has changed so that something else would happen now, nothing is
 * written, and `done` is false: the caller asks again with the new plan.
 */
export function organizeList(repos: Repos, listId: string, asked: string): Promise<{ done: boolean; plan: OrganizePlan }> {
  return repos.tx(async (r) => {
    const plan = await planFor(r, listId)
    if (organizePrompt(plan).message !== asked) return { done: false, plan }
    for (const id of plan.removals) await r.listItems.remove(id)
    for (const u of plan.updates) await r.listItems.update(u.id, { text: u.text })
    for (const ids of plan.orders) await r.listItems.reorder(listId, ids, { fewest: true })
    return { done: true, plan }
  })
}
