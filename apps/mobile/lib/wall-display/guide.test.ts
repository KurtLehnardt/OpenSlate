/** The words of the Guided Access guide (#180), checked against what Apple's pages say (the pull request cites them). */
import { describe, expect, it } from 'vitest'
import { guidedAccessGuide, guidedAccessStatusLabel, stepLabel } from './guide'

const ipad = guidedAccessGuide(true)
const phone = guidedAccessGuide(false)
const all = (g: typeof ipad) =>
  [g.title, g.intro, ...g.steps, ...g.notes.flatMap((n) => [n.title, n.text, ...(n.items ?? []), n.after ?? ''])].join('\n')
const note = (g: typeof ipad, id: string) => g.notes.find((n) => n.id === id)!

describe('on an iPad', () => {
  it('names the device in the title', () => {
    expect(ipad.title).toBe('Lock this iPad to OpenSlate')
  })

  it('has five steps, in order: turn on, passcode, auto-lock, start, end', () => {
    expect(ipad.steps).toHaveLength(5)
    const [on, passcode, autoLock, start, end] = ipad.steps
    expect(on).toMatch(/Settings.*Accessibility.*Guided Access.*turn on Guided Access/)
    expect(passcode).toMatch(/Passcode Settings.*Set Guided Access Passcode/)
    // One answer for both households, in the step itself.
    expect(autoLock).toMatch(/Display Auto-Lock\. Choose Never, or a time if you use Sleep mode\./)
    expect(start).toMatch(/three times/)
    expect(start).toMatch(/tap Start/)
    expect(end).toMatch(/three times.*passcode.*End/)
  })

  it('says where the Home button and the top button differ, both to start and to end', () => {
    for (const step of ipad.steps.slice(3)) {
      expect(step).toMatch(/top button/)
      expect(step).toMatch(/Home button/)
    }
    expect(all(ipad)).not.toMatch(/side button/)
  })

  it('says the steps hold from iPadOS 17 on, and which versions end with two clicks', () => {
    expect(ipad.intro).toMatch(/The steps are the same on iPadOS 17 and later\./)
    expect(ipad.intro).not.toMatch(/once/)
    expect(ipad.steps[4]).toMatch(/Face ID or Touch ID.*iPadOS 18 and earlier use two clicks/)
  })

  it('never says the app turns the lock on', () => {
    expect(ipad.intro).toMatch(/OpenSlate cannot turn it on for you/)
  })

  it('lists what may not work, one short line each, and what to do about it', () => {
    const leaving = note(ipad, 'leaving')
    for (const feature of [
      'web links',
      'Kroger sign-in and cart',
      'developer.kroger.com',
      'iPad Settings',
      'camera',
      'photo and file pickers',
      'backup',
      'household invitation',
      'another app',
      'an iPadOS question about access to calendars, photos or notifications',
    ])
      expect(leaving.items!.filter((item) => item.includes(feature)), feature).toHaveLength(1)
    expect(leaving.after).toBe('End Guided Access first, then start it again.')
  })

  it('says what sleep mode needs, what to do if the screen did not stay on, and about emergencies', () => {
    expect(note(ipad, 'sleep').text).toMatch(/Never.*stays lit.*choose a time.*stayed on.*if it did not, choose Never\./)
    expect(note(ipad, 'emergency').text).toMatch(/Emergency.*Crash Detection/)
  })

  it('claims nothing about hiding other apps\' notifications (Apple does not document it)', () => {
    // The one mention is the question about access, which may not be answerable while locked.
    expect(all(ipad).match(/notification/gi)).toHaveLength(1)
    expect(all(ipad)).not.toMatch(/notifications? (are|is|will be|stay)/i)
  })
})

describe('on an iPhone', () => {
  it('has the same steps with its own names', () => {
    expect(phone.title).toBe('Lock this iPhone to OpenSlate')
    expect(phone.steps).toHaveLength(5)
    expect(phone.steps[3]).toMatch(/side button/)
    expect(phone.steps[4]).toMatch(/side button/)
    expect(phone.intro).toMatch(/The steps are the same on iOS 17 and later\./)
    expect(phone.steps[4]).toMatch(/iOS 18 and earlier use two clicks/)
    expect(note(phone, 'leaving').items).toContain('answering an iOS question about access to calendars, photos or notifications')
    expect(all(phone)).not.toMatch(/iPad|top button/)
  })
})

describe('labels', () => {
  it('reads a step as its place in the list', () => {
    expect(stepLabel(0, 5, 'Open Settings.')).toBe('Step 1 of 5. Open Settings.')
  })

  it('says on or off, and nothing when it is not known', () => {
    expect(guidedAccessStatusLabel(true)).toBe('Guided Access: On now')
    expect(guidedAccessStatusLabel(false)).toBe('Guided Access: Off')
    expect(guidedAccessStatusLabel(null)).toBeNull()
  })
})
