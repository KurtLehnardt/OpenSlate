/** What the dinner tile says, and what the agenda leaves out for it (docs/specs/today-screen.md 3.3, 3.4). */
import { describe, expect, it } from 'vitest'
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { dinnerEvents, sidesLine } from './dinner'

const event = (more: Partial<CalendarEventData>): CalendarEventData => ({ id: 'e', title: 'x', start_time: '2027-05-13T18:00:00', all_day: false, ...more })
const fromProvider = (sourceKind: string, sourceName: string) => event({ external: { sourceKind }, sourceName } as never)

describe('dinnerEvents', () => {
  const isDinner = dinnerEvents('Dinner')

  it('the calendar event of a dinner, and a repeating dinner the calendar shows', () => {
    expect(isDinner(event({ meal_type: 'dinner' }))).toBe(true)
    expect(isDinner(fromProvider('meal_series', 'Dinner, repeating meal'))).toBe(true)
  })

  it('no other meal and no other event, whatever its name', () => {
    expect(isDinner(event({ meal_type: 'lunch' }))).toBe(false)
    expect(isDinner(event({ title: 'Dinner' }))).toBe(false)
    expect(isDinner(fromProvider('meal_series', 'Breakfast, repeating meal'))).toBe(false)
    expect(isDinner(fromProvider('ics', 'Dinner, repeating meal'))).toBe(false)
    expect(isDinner(fromProvider('device', 'Dinner'))).toBe(false)
  })

  it('a renamed dinner category is followed by its name', () => {
    const isSupper = dinnerEvents('Supper')
    expect(isSupper(event({ meal_type: 'dinner' }))).toBe(true)
    expect(isSupper(fromProvider('meal_series', 'Supper, repeating meal'))).toBe(true)
    expect(isSupper(fromProvider('meal_series', 'Dinner, repeating meal'))).toBe(false)
  })
})

describe('sidesLine', () => {
  it('names the first side dish and counts the rest', () => {
    expect(sidesLine(['Lasagna'])).toBeNull()
    expect(sidesLine(['Lasagna', 'green salad'])).toBe('with green salad')
    expect(sidesLine(['Soup', 'fruit', 'bread', 'cheese'])).toBe('with fruit, 2 more')
  })
})
