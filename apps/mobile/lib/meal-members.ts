/**
 * Meals for some members (meal planner depth P5, issue #309; design
 * docs/specs/meal-planner-depth.md 5.4, 10.1, 10.2 and 10.5).
 *
 * What the meal sheet's "For" chips, the grid's member filter and the cells'
 * avatars need from a meal's member_ids. The storage rules (unique ids, the
 * limit, the linked event following the meal's members) live in the meals
 * repository and lib/meal-dishes.ts; the filter rule is mealMatchesFilter
 * there, which uses the calendar's selection logic (lib/calendar-filter.ts).
 * Nothing here writes.
 *
 * Empty member_ids means the whole family, and so does a list in which no
 * member is active (a removed member's id stays in the row; 5.4).
 *
 * PURE: no React, no database, no clock.
 */
import { activeMealMembers } from './meal-dishes'
import { joinNames, membersFor, toggleMemberId } from './member-assign'

type ActiveMember = { id: string; deleted_at?: string | null }

/**
 * The meal's members who are active, as member objects in the meal's order
 * (the first is the linked event's primary member). Empty means the whole
 * family: the "Everyone" chip is on and the cell shows no avatars.
 */
export function mealMembersOf<M extends ActiveMember>(memberIds: readonly string[], members: readonly M[]): M[] {
  return membersFor(activeMealMembers(memberIds, members), members)
}

/**
 * The member_ids to save after a tap on a "For" chip, or null when nothing
 * changes. `tapped` is a member id, or null for "Everyone".
 *
 * A member chip adds or removes that member among the meal's active members
 * and keeps every id the chips cannot show (spec 5.4: "the id stays"): a
 * member whose record waits in sync quarantine keeps the meal once it arrives,
 * and a removed member's id stays harmlessly unread. "Everyone" clears the
 * list, and so does taking the last active member off: the meal is then for
 * the whole family, whatever ids it held.
 */
export function nextMealMembers(memberIds: readonly string[], tapped: string | null, members: readonly ActiveMember[]): string[] | null {
  const current = activeMealMembers(memberIds, members)
  if (tapped === null) return current.length === 0 ? null : []
  const activeIds = new Set(members.filter((m) => !m.deleted_at).map((m) => m.id))
  if (!activeIds.has(tapped)) return null
  const next = toggleMemberId(current, tapped)
  if (next.length === 0) return []
  return [...next, ...[...new Set(memberIds)].filter((id) => !activeIds.has(id))]
}

/** The accessibility label of a "For" chip: "For everyone", "For Ann". Its selected state is announced separately. */
export const forChipLabel = (name: string | null): string => (name === null ? 'For everyone' : `For ${name}`)

/**
 * What a tap on a "For" chip does, read after its label. `someoneChosen`: the
 * meal is already for some members, so a tap on another adds them.
 */
export function forChipHint(name: string | null, selected: boolean, someoneChosen: boolean): string {
  if (name === null) return selected ? 'This meal is for the whole family' : 'Plans this meal for the whole family'
  if (selected) return `Takes ${name} off this meal`
  return someoneChosen ? `Adds ${name} to this meal` : `Plans this meal for ${name}`
}

/** Under the "For" chips when the meal has a linked calendar event, whose members follow the meal's (spec 8). */
export const FOR_FOLLOWS_EVENT_NOTE = "This meal has a calendar event. Changing who it is for changes the event's people too."

/** "For Ann and Bo." in a cell's sentence (10.5), or '' for a meal for the whole family. */
export const mealForSentence = (names: readonly string[]): string => (names.length === 0 ? '' : `For ${joinNames(names)}.`)

/** One line saying what the grid's member filter shows; read out after a chip changes. */
export const mealFilterSummary = (selectedNames: readonly string[]): string =>
  selectedNames.length === 0 ? 'Showing meals for everyone' : `Showing meals for ${joinNames(selectedNames)}`

/** The grid's member filter, read by VoiceOver before its chips. */
export const MEAL_FILTER_LABEL = 'Show meals for'

/** Hint of a member chip in the grid's filter. */
export const mealFilterChipHint = (selected: boolean): string =>
  selected ? 'Tap to stop filtering by this member' : 'Tap to show only meals for this member and the whole family'

/** Hint of the filter's "All" chip. */
export const MEAL_FILTER_ALL_HINT = 'Tap to show meals for every member'

/** A planned slot that the member filter leaves out: its dishes are not shown, and it is never offered as empty. */
export const filteredOutCellLabel = (categoryName: string, dayLabel: string): string =>
  `${categoryName}, ${dayLabel}: planned for other members.`
