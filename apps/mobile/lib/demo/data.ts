/**
 * What the demo household contains (issue #258): invented people and places, and days that move with today, so that the
 * store screenshots always show a full week: weekly events have a fixed weekday, and the meal plan reaches six days
 * back and ahead. Titles are short, because a week on a phone shows only a few letters. No name, address or photo of a
 * real person belongs here.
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

/**
 * When an event is: every week on a weekday (0 is Sunday), from two weeks ago; once on a weekday, this many weeks from
 * the current one (weeks from Sunday); or once, this many days from today.
 */
export type DemoWhen = { every: number } | { weekday: number; week: number } | { day: number }

export interface DemoEvent {
  title: string
  who: readonly Person[]
  when: DemoWhen
  /** 'HH:mm'; without it the event lasts all day. */
  from?: string
  to?: string
  /** All day only: how many days it lasts. */
  days?: number
  place?: string
  note?: string
  countdown?: boolean
}

export const DEMO_EVENTS: readonly DemoEvent[] = [
  // Every weekday has something in the morning, which is what a week on a phone shows.
  { title: 'Bake', who: ['robin', 'alex', 'juno', 'milo'], when: { every: 0 }, from: '08:30', to: '09:30' },
  { title: 'Hike', who: ['robin', 'juno'], when: { every: 0 }, from: '10:30', to: '12:00' },
  { title: 'Yoga', who: ['robin'], when: { every: 1 }, from: '08:00', to: '09:00' },
  { title: 'Swim', who: ['milo'], when: { every: 1 }, from: '15:30', to: '16:15', place: 'Town pool', note: 'Goggles are in the blue bag.' },
  { title: 'Lunch', who: ['alex'], when: { every: 2 }, from: '12:00', to: '13:00' },
  { title: 'Judo', who: ['juno'], when: { every: 2 }, from: '16:30', to: '18:00' },
  { title: 'Run', who: ['alex'], when: { every: 3 }, from: '07:45', to: '08:45' },
  { title: 'Books', who: ['juno', 'milo'], when: { every: 3 }, from: '15:00', to: '16:30', place: 'Town library' },
  { title: 'Art', who: ['milo'], when: { every: 4 }, from: '09:00', to: '10:30' },
  { title: 'Choir', who: ['robin'], when: { every: 4 }, from: '19:30', to: '21:00' },
  { title: 'Piano', who: ['juno'], when: { every: 5 }, from: '11:00', to: '11:45' },
  { title: 'Movie', who: ['robin', 'alex', 'juno', 'milo'], when: { every: 5 }, from: '18:30', to: '20:30', note: 'We make the popcorn.' },
  { title: 'Game', who: ['juno'], when: { every: 6 }, from: '09:00', to: '10:30', place: 'Riverside field', note: 'Bring the red shirt and water.' },
  { title: 'Shop', who: ['robin', 'milo'], when: { every: 6 }, from: '11:00', to: '12:00', place: 'Farmers market' },

  { title: 'Bank', who: ['robin'], when: { weekday: 1, week: 0 }, from: '10:00', to: '10:45' },
  { title: 'Vet', who: ['alex'], when: { weekday: 3, week: 0 }, from: '11:00', to: '12:00', note: "The cat's yearly visit." },
  { title: 'Tires', who: ['alex'], when: { weekday: 4, week: 0 }, from: '11:00', to: '12:00' },
  { title: 'Party', who: ['milo'], when: { day: 0 }, from: '15:00', to: '17:00', note: 'The present is in the hall.' },
  { title: 'Parent evening', who: ['alex'], when: { weekday: 3, week: 1 }, from: '18:00', to: '19:00', place: 'School hall' },
  { title: 'Grandparents visit', who: ['robin', 'alex', 'juno', 'milo'], when: { weekday: 5, week: 1 }, days: 2 },
  { title: "Juno's birthday", who: ['juno'], when: { day: 9 }, countdown: true, note: 'Pick up the cake at noon.' },
  // Friday and Saturday: a week starts on Sunday, and a bar over two weeks has no room for its title.
  { title: 'Lake weekend', who: ['robin', 'alex', 'juno', 'milo'], when: { weekday: 5, week: 3 }, days: 2, countdown: true },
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
  { title: 'Brush teeth', icon: '🪥', who: ['juno', 'milo'], stars: 1, category: 'Home', repeat: 'RRULE:FREQ=DAILY', block: 'morning', doneToday: ['juno'], history: 10 },
  { title: 'Read for 20 minutes', icon: '📚', who: ['juno'], stars: 3, category: 'School', repeat: 'RRULE:FREQ=DAILY', block: 'afternoon', history: 9 },
  { title: 'Empty the dishwasher', icon: '🍽️', who: ['robin'], stars: 0, category: 'Chores', repeat: 'RRULE:FREQ=DAILY', block: 'morning', doneToday: ['robin'], history: 5 },
  { title: 'Pack the lunches', icon: '🥪', who: ['alex'], stars: 0, category: 'Chores', repeat: 'RRULE:FREQ=DAILY', block: 'morning', doneToday: ['alex'], history: 4 },
  { title: 'Tidy the living room', icon: '🧸', who: ['milo'], stars: 2, category: 'Home', repeat: 'RRULE:FREQ=DAILY', block: 'evening', history: 8 },
  { title: 'Feed the cat', icon: '🐈', who: ['milo'], stars: 2, category: 'Chores', repeat: 'RRULE:FREQ=DAILY', note: 'One scoop, and fresh water.', doneToday: ['milo'], history: 11 },
  { title: 'Set the table', icon: '🍴', who: ['juno'], stars: 2, category: 'Chores', repeat: 'RRULE:FREQ=DAILY', history: 7 },
  { title: 'Take out the recycling', icon: '♻️', who: ['alex'], stars: 0, category: 'Chores', repeat: 'RRULE:FREQ=WEEKLY' },
  { title: 'Water the plants', icon: '🪴', who: [], stars: 3, category: 'Home', note: 'Anyone can take this one.' },
]

export const DEMO_REWARDS: ReadonlyArray<{ title: string; stars: number; note?: string; approvedFor?: Person; askedBy?: Person }> = [
  { title: "Choose Friday's movie", stars: 15, approvedFor: 'juno' },
  { title: 'Ice cream trip', stars: 20, askedBy: 'milo' },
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

/**
 * Titles of starter recipes (lib/starter-recipes) or short words, by day from today. Six days back and ahead, so that
 * the week shown has a dinner every day on any weekday. The next days stay open for Plan my week.
 */
export const DEMO_MEALS: ReadonlyArray<{ day: number; meal: 'breakfast' | 'lunch' | 'dinner'; recipe?: string; title?: string }> = [
  { day: -6, meal: 'dinner', recipe: 'Greek chicken bowls' },
  { day: -5, meal: 'breakfast', title: 'Toast' },
  { day: -5, meal: 'dinner', recipe: 'Spinach soufflé' },
  { day: -4, meal: 'lunch', title: 'Wraps' },
  { day: -4, meal: 'dinner', recipe: 'Turkey chili' },
  { day: -3, meal: 'breakfast', title: 'Yogurt' },
  { day: -3, meal: 'dinner', recipe: 'Beef pasta bake' },
  { day: -2, meal: 'lunch', title: 'Salad' },
  { day: -2, meal: 'dinner', recipe: 'Lentil soup' },
  { day: -1, meal: 'breakfast', title: 'Oatmeal' },
  { day: -1, meal: 'lunch', title: 'Leftovers' },
  { day: -1, meal: 'dinner', recipe: 'Chicken burrito bowls' },
  { day: 0, meal: 'breakfast', recipe: 'Fluffy pancakes' },
  { day: 0, meal: 'lunch', title: 'Soup' },
  { day: 0, meal: 'dinner', recipe: 'Sheet-pan chicken with vegetables' },
  { day: 1, meal: 'breakfast', recipe: 'Veggie egg cups' },
  { day: 1, meal: 'lunch', title: 'Leftovers' },
  { day: 1, meal: 'dinner', recipe: 'Black bean and sweet potato bowls' },
  { day: 2, meal: 'lunch', title: 'Wraps' },
  { day: 2, meal: 'dinner', recipe: 'Baked salmon with green beans' },
  { day: 3, meal: 'breakfast', title: 'Toast' },
  { day: 3, meal: 'dinner', recipe: 'Turkey chili' },
  { day: 4, meal: 'breakfast', recipe: 'Fluffy pancakes' },
  { day: 4, meal: 'dinner', recipe: 'Roast beef with vegetables' },
  { day: 5, meal: 'lunch', title: 'Salad' },
  { day: 5, meal: 'dinner', recipe: 'Beef and broccoli with rice' },
  { day: 6, meal: 'dinner', recipe: 'Beef pasta bake' },
]

export const DEMO_PANTRY: ReadonlyArray<{ name: string; quantity?: string; unit?: string; staple?: boolean; expiresIn?: number }> = [
  { name: 'Rice', quantity: '5', unit: 'lb', staple: true },
  { name: 'Olive oil', staple: true },
  { name: 'Salt', staple: true },
  { name: 'Ground cumin', staple: true },
  { name: 'Smoked paprika', staple: true },
  { name: 'Garlic' },
  { name: 'Onions', quantity: '4' },
  { name: 'Carrots', quantity: '1', unit: 'bag' },
  { name: 'Dried brown lentils', quantity: '1', unit: 'lb' },
  { name: 'Canned diced tomatoes', quantity: '2', unit: 'cans' },
  { name: 'Vegetable broth', quantity: '2', unit: 'cartons' },
  { name: 'Canned black beans', quantity: '3', unit: 'cans' },
  { name: 'Spinach', quantity: '1', unit: 'bag', expiresIn: 2 },
]
