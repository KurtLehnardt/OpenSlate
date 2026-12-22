import { describe, expect, it } from 'vitest'
import { LOCAL_TARGET, LOCAL_TARGET_LABEL, calendarTargets, defaultTargetId, targetLabel } from './targets'

const cal = (id: string, mod = true, sourceName = 'iCloud') => ({
  id,
  title: `Cal ${id}`,
  color: '#112233',
  sourceId: 's',
  sourceName,
  sourceType: 'caldav',
  allowsModifications: mod,
})
const settings = (selected: string[], target = 'local') => ({ selected, members: {}, target })

describe('calendar field choices (R5.1)', () => {
  it('always starts with OpenSlate (this device)', () => {
    const t = calendarTargets([], settings([]))
    expect(t).toHaveLength(1)
    expect(t[0]).toMatchObject({ id: LOCAL_TARGET, label: 'OpenSlate (this device)' })
    expect(LOCAL_TARGET_LABEL).toBe('OpenSlate (this device)')
  })

  it('adds each selected calendar that allows modifications, and no other', () => {
    const t = calendarTargets([cal('a'), cal('b', false), cal('c')], settings(['a', 'b']))
    expect(t.map((x) => x.id)).toEqual([LOCAL_TARGET, 'a'])
  })

  it('names the account so two calendars with the same name can be told apart (R10.3)', () => {
    const t = calendarTargets([cal('a', true, 'Gmail')], settings(['a']))
    expect(t[1].label).toBe('Cal a')
    expect(targetLabel(t[1])).toBe('Cal a, Gmail')
    expect(targetLabel(t[0])).toBe('OpenSlate (this device)')
  })
})

describe('default calendar for a new event (R5.1, R5.4)', () => {
  it('is OpenSlate unless the user chose a calendar that is still writable and selected', () => {
    const cals = [cal('a'), cal('b', false)]
    expect(defaultTargetId(cals, settings(['a']))).toBe(LOCAL_TARGET)
    expect(defaultTargetId(cals, settings(['a'], 'a'))).toBe('a')
    expect(defaultTargetId(cals, settings(['a'], 'b'))).toBe(LOCAL_TARGET)
    expect(defaultTargetId(cals, settings([], 'a'))).toBe(LOCAL_TARGET)
    expect(defaultTargetId(cals, settings(['a'], 'gone'))).toBe(LOCAL_TARGET)
  })
})
