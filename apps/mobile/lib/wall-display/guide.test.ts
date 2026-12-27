/** The words of the Guided Access guide (#180), checked against what Apple's pages say (the pull request cites them). */
import { describe, expect, it } from 'vitest'
import { guidedAccessGuide, guidedAccessStatusLabel, stepLabel } from './guide'

const ipad = guidedAccessGuide(true)
const phone = guidedAccessGuide(false)
const all = (g: typeof ipad) => [g.title, g.intro, ...g.steps, ...g.notes.flatMap((n) => [n.title, n.text])].join('\n')

describe('on an iPad', () => {
  it('names the device in the title', () => {
    expect(ipad.title).toBe('Lock this iPad to OpenSlate')
  })

  it('has five steps, in order: turn on, passcode, auto-lock, start, end', () => {
    expect(ipad.steps).toHaveLength(5)
    const [on, passcode, autoLock, start, end] = ipad.steps
    expect(on).toMatch(/Settings.*Accessibility.*Guided Access.*turn on Guided Access/)
    expect(passcode).toMatch(/Passcode Settings.*Set Guided Access Passcode/)
    expect(autoLock).toMatch(/Display Auto-Lock.*Never/)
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

  it('names iPadOS 17 and 26, and the one way ending differs on 17 (Face ID or Touch ID)', () => {
    expect(ipad.intro).toMatch(/iPadOS 17 and iPadOS 26/)
    expect(all(ipad)).toMatch(/Face ID or Touch ID.*iPadOS 17.*two clicks/)
  })

  it('never says the app turns the lock on', () => {
    expect(ipad.intro).toMatch(/OpenSlate cannot turn it on for you/)
  })

  it('lists what leaves the app in one sentence', () => {
    const note = ipad.notes.find((n) => n.id === 'leaving')!
    const [sentence] = note.text.split('. ')
    for (const feature of [
      'web links',
      'Kroger',
      'iPad Settings',
      'camera',
      'photo and file pickers',
      'backup',
      'household invitation',
      'another app',
    ])
      expect(sentence, feature).toContain(feature)
  })

  it('says what sleep mode needs, and what Apple says about emergencies', () => {
    expect(ipad.notes.find((n) => n.id === 'sleep')!.text).toMatch(/Never.*stays lit.*choose a time/)
    expect(ipad.notes.find((n) => n.id === 'emergency')!.text).toMatch(/Emergency.*Crash Detection/)
  })

  it('claims nothing about other apps\' notifications (Apple does not document it)', () => {
    expect(all(ipad)).not.toMatch(/notification/i)
  })
})

describe('on an iPhone', () => {
  it('has the same steps with its own names', () => {
    expect(phone.title).toBe('Lock this iPhone to OpenSlate')
    expect(phone.steps).toHaveLength(5)
    expect(phone.steps[3]).toMatch(/side button/)
    expect(phone.steps[4]).toMatch(/side button/)
    expect(phone.intro).toMatch(/iOS 17 and iOS 26/)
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
