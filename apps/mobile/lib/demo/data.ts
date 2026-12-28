/**
 * What the demo household contains (issue #258): invented people and places, and days counted from today, so that the
 * store screenshots always show a full week. No name, address or photo of a real person belongs here.
 *
 * Development builds only: lib/demo/not-in-release.test.ts.
 */
import { MEMBER_COLORS } from '../member-colors'
import type { MemberRole } from '../onboarding/setup'

// The colours a family picks from (lib/member-colors.ts).
const [INDIGO, , PINK, , AMBER, GREEN] = MEMBER_COLORS

export const DEMO_HOUSEHOLD_NAME = 'Maple House'

export type Person = 'robin' | 'alex' | 'juno' | 'milo'

export const DEMO_PEOPLE: ReadonlyArray<{ key: Person; name: string; role: MemberRole; color: string }> = [
  { key: 'robin', name: 'Robin', role: 'admin', color: INDIGO },
  { key: 'alex', name: 'Alex', role: 'admin', color: GREEN },
  { key: 'juno', name: 'Juno', role: 'child', color: PINK },
  { key: 'milo', name: 'Milo', role: 'child', color: AMBER },
]

export interface DemoEvent {
  title: string
  who: readonly Person[]
  /** Days from today. */
  day: number
  /** 'HH:mm'; without it the event lasts all day. */
  from?: string
  to?: string
  /** All day only: how many days it lasts. */
  days?: number
  /** Repeats every week on this weekday, starting two weeks earlier. */
  weekly?: boolean
  place?: string
  note?: string
  countdown?: boolean
}

export const DEMO_EVENTS: readonly DemoEvent[] = [
  { title: 'Swimming lesson', who: ['milo'], day: 0, from: '15:30', to: '16:15', weekly: true, place: 'Town pool', note: 'Goggles are in the blue bag.' },
  { title: 'Call the plumber', who: ['alex'], day: 0, from: '09:00', to: '09:15', note: 'Ask about the kitchen tap.' },
  { title: 'Choir', who: ['robin'], day: 0, from: '19:30', to: '21:00', weekly: true },
  { title: 'Soccer practice', who: ['juno'], day: 1, from: '16:30', to: '18:00', weekly: true, place: 'Riverside field', note: 'Bring the red shirt and water.' },
  { title: 'Dentist', who: ['milo', 'robin'], day: 1, from: '10:00', to: '10:45' },
  { title: 'Library afternoon', who: ['juno', 'milo'], day: 2, from: '15:00', to: '16:30', weekly: true },
  { title: 'Team lunch', who: ['alex'], day: 2, from: '12:00', to: '13:00' },
  { title: 'Piano lesson', who: ['juno'], day: 3, from: '17:00', to: '17:45', weekly: true },
  { title: 'Game night with the neighbors', who: ['robin', 'alex', 'juno', 'milo'], day: 3, from: '18:30', to: '20:30', note: 'We bring the snacks.' },
  { title: 'Grandparents visit', who: ['robin', 'alex', 'juno', 'milo'], day: 4, days: 2 },
  { title: 'Farmers market', who: ['robin', 'milo'], day: 5, from: '09:30', to: '11:00' },
  { title: 'Parent evening', who: ['alex'], day: 6, from: '18:00', to: '19:00', place: 'School hall' },
  { title: "Juno's birthday", who: ['juno'], day: 9, countdown: true, note: 'Pick up the cake at noon.' },
  { title: 'Lake weekend', who: ['robin', 'alex', 'juno', 'milo'], day: 18, days: 3, countdown: true },
  { title: 'Car service', who: ['alex'], day: -1, from: '08:30', to: '09:30' },
  { title: 'Hike at the lake', who: ['robin', 'alex', 'juno', 'milo'], day: -3, from: '10:00', to: '14:00' },
]

export interface DemoTask {
  title: string
  icon: string
  who: readonly Person[]
  stars: number
  category: string
  repeat?: 'RRULE:FREQ=DAILY' | 'RRULE:FREQ=WEEKLY'
  block?: 'morning' | 'afternoon' | 'evening'
  note?: string
  /** Done today by these people. */
  doneToday?: readonly Person[]
  /** Of the last two weeks, how many days in a row were done (history). */
  history?: number
}

export const DEMO_TASKS: readonly DemoTask[] = [
  { title: 'Make the bed', icon: '🛏️', who: ['juno', 'milo'], stars: 1, category: 'Home', repeat: 'RRULE:FREQ=DAILY', block: 'morning', doneToday: ['juno', 'milo'], history: 12 },
  { title: 'Pack the school bag', icon: '🎒', who: ['juno', 'milo'], stars: 1, category: 'School', repeat: 'RRULE:FREQ=DAILY', block: 'morning', doneToday: ['juno'], history: 10 },
  { title: 'Homework', icon: '📚', who: ['juno'], stars: 3, category: 'School', repeat: 'RRULE:FREQ=DAILY', block: 'afternoon', history: 9 },
  { title: 'Tidy the living room', icon: '🧸', who: ['milo'], stars: 2, category: 'Home', repeat: 'RRULE:FREQ=DAILY', block: 'evening', history: 8 },
  { title: 'Feed the cat', icon: '🐈', who: ['milo'], stars: 2, category: 'Chores', repeat: 'RRULE:FREQ=DAILY', note: 'One scoop, and fresh water.', doneToday: ['milo'], history: 11 },
  { title: 'Set the table', icon: '🍽️', who: ['juno'], stars: 2, category: 'Chores', repeat: 'RRULE:FREQ=DAILY', history: 7 },
  { title: 'Take out the recycling', icon: '♻️', who: ['alex'], stars: 0, category: 'Chores', repeat: 'RRULE:FREQ=WEEKLY' },
  { title: 'Water the plants', icon: '🪴', who: [], stars: 3, category: 'Home', note: 'Anyone can take this one.' },
]

export const DEMO_REWARDS: ReadonlyArray<{ title: string; stars: number; note?: string; approvedFor?: Person; askedBy?: Person }> = [
  { title: "Choose Friday's movie", stars: 15, approvedFor: 'juno' },
  { title: 'Ice cream trip', stars: 20, askedBy: 'milo' },
  { title: 'Stay up 30 minutes longer', stars: 25 },
  { title: 'Afternoon at the pool', stars: 60, note: 'Bring a friend.' },
]

export interface DemoList {
  name: string
  type: 'shopping' | 'todo' | 'other'
  color?: string
  /** Items by section; '' is no section. A leading '*' means ticked. */
  sections: Readonly<Record<string, readonly string[]>>
}

export const DEMO_LISTS: readonly DemoList[] = [
  {
    name: 'Groceries',
    type: 'shopping',
    color: GREEN,
    sections: {
      Produce: ['Broccoli', '*Bananas', 'Sweet potatoes', '*Spinach'],
      Dairy: ['*Milk', 'Greek yogurt', 'Eggs'],
      Pantry: ['Black beans', 'Rice', '*Oats'],
    },
  },
  { name: 'Packing for the lake', type: 'todo', sections: { '': ['*Swimsuits', 'Sunscreen', 'Card games', 'Rain jackets', '*Flashlight'] } },
  { name: 'Notes for the sitter', type: 'other', sections: { '': ['Bedtime is at eight', 'The cat stays inside', 'Snacks are on the second shelf'] } },
]

/** Titles of starter recipes (lib/starter-recipes), by day from today. The days after day 5 stay open for Plan my week. */
export const DEMO_MEALS: ReadonlyArray<{ day: number; meal: 'breakfast' | 'lunch' | 'dinner'; recipe?: string; title?: string }> = [
  { day: -3, meal: 'dinner', recipe: 'Beef pasta bake' },
  { day: -2, meal: 'dinner', recipe: 'Lentil soup' },
  { day: -1, meal: 'dinner', recipe: 'Chicken burrito bowls' },
  { day: 0, meal: 'breakfast', recipe: 'Overnight oats' },
  { day: 0, meal: 'dinner', recipe: 'Sheet-pan chicken with vegetables' },
  { day: 1, meal: 'breakfast', recipe: 'Veggie egg cups' },
  { day: 1, meal: 'lunch', title: 'Leftovers' },
  { day: 1, meal: 'dinner', recipe: 'Black bean and sweet potato bowls' },
  { day: 2, meal: 'dinner', recipe: 'Baked salmon with green beans' },
  { day: 3, meal: 'dinner', recipe: 'Turkey chili' },
  { day: 4, meal: 'breakfast', recipe: 'Fluffy pancakes' },
  { day: 4, meal: 'dinner', recipe: 'Roast beef with vegetables' },
  { day: 5, meal: 'dinner', recipe: 'Beef and broccoli with rice' },
]

export const DEMO_PANTRY: ReadonlyArray<{ name: string; quantity?: string; unit?: string; staple?: boolean; expiresIn?: number }> = [
  { name: 'Rice', quantity: '2', unit: 'kg', staple: true },
  { name: 'Olive oil', staple: true },
  { name: 'Black beans', quantity: '3', unit: 'cans' },
  { name: 'Lentils', quantity: '500', unit: 'g' },
  { name: 'Spinach', quantity: '1', unit: 'bag', expiresIn: 2 },
]
