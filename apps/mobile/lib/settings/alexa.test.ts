import { describe, expect, it } from 'vitest'
import type { DeviceCalendar } from '../external-calendar/device/calendars'
import { LOCAL_TARGET } from '../external-calendar/device/constants'
import type { DeviceCalendarSettings } from '../external-calendar/device/settings'
import { alexaCalendars, alexaMayRead, chooseCalendar } from './alexa'

const cal = (id: string, sourceType = 'caldav', allowsModifications = true): DeviceCalendar => ({
  id,
  title: id,
  color: null,
  sourceId: 's',
  sourceName: 'iCloud',
  sourceType,
  allowsModifications,
})
const settings = (target: string, selected: string[] = []): DeviceCalendarSettings => ({ selected, members: { home: ['m1'] }, target })

describe('which calendars Alexa may read', () => {
  it.each([
    ['caldav', true, true],
    ['exchange', true, true],
    ['com.google', true, true],
    ['caldav', false, false],
    ['local', true, false],
    ['LOCAL', true, false],
    ['subscribed', true, false],
    ['birthdays', true, false],
  ])('%s, writable %s: %s', (sourceType, writable, readable) => {
    expect(alexaMayRead(cal('c', sourceType, writable))).toBe(readable)
  })
})

describe('what is chosen', () => {
  const home = cal('home')
  const onDevice = cal('mine', 'local')

  it('is OpenSlate until somebody chooses', () => {
    expect(alexaCalendars([home, onDevice], settings(LOCAL_TARGET))).toEqual({ options: [home], current: LOCAL_TARGET })
  })

  it('is the calendar that new events go to, and nothing when Alexa cannot read that one', () => {
    expect(alexaCalendars([home, onDevice], settings('home', ['home'])).current).toBe('home')
    expect(alexaCalendars([home, onDevice], settings('mine', ['mine'])).current).toBeNull()
  })
})

describe('a choice', () => {
  it('shows the calendar and sends new events to it, and leaves the other calendars alone', () => {
    expect(chooseCalendar('home')(settings(LOCAL_TARGET, ['work']))).toEqual({ selected: ['work', 'home'], target: 'home' })
    expect(chooseCalendar('work')(settings(LOCAL_TARGET, ['work']))).toEqual({ target: 'work' })
  })

  it('OpenSlate takes only the new events back: the calendar stays on the screen', () => {
    expect(chooseCalendar(LOCAL_TARGET)(settings('home', ['home']))).toEqual({ target: LOCAL_TARGET })
  })
})
