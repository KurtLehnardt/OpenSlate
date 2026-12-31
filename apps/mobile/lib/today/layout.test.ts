import { describe, expect, it } from 'vitest'
import { dayKeyForms } from '../dates'
import { RAIL_WIDTH } from '../tab-shell'
import { MIN_AGENDA_HEIGHT, buttonBelow, buttonsStacked, moreBelowDate, moreButtonRoom, planAgenda, tileColumnRoom, todayForm, todayMetrics, totalTextFactor, unitHeights, WIDEST_DATE, type MetricsInput } from './layout'
import { firstThatFits, textLines, textWidth } from './text-width'

const TWELVE = ['10:30 PM', '12:30 AM']
const metrics = (over: Partial<MetricsInput> = {}) => todayMetrics({ width: 928, height: 744, factor: 1, spacing: 'compact', isPad: true, times: TWELVE, ...over })

describe('todayForm', () => {
  it.each([
    ['iPad in landscape, beside the rail', 1024 - RAIL_WIDTH, 744, 1, 'wide'],
    ['the largest iPad in landscape', 1366 - RAIL_WIDTH, 1000, 1, 'wide'],
    ['the narrowest window with the rail', 996 - RAIL_WIDTH, 744, 1, 'wide'],
    ['the widest window without it', 995, 700, 1, 'wide'],
    ['iPad in portrait', 768, 954, 1, 'medium'],
    ['two thirds of Split View', 678, 694, 1, 'medium'],
    ['iPhone in landscape', 852, 340, 1, 'medium'],
    ['a wide but low window', 1000, 599, 1, 'medium'],
    ['half of Split View', 507, 694, 1, 'narrow'],
    ['one third of Split View', 320, 694, 1, 'narrow'],
    ['iPhone in portrait', 393, 710, 1, 'narrow'],
  ] as const)('%s', (_, width, height, factor, form) => expect(todayForm({ width, height, factor })).toBe(form))

  it('larger text: wide up to 1.25, medium up to 1.5, narrow above', () => {
    const forms = (width: number) => [1, 1.25, 1.26, 1.5, 1.51, 2].map((factor) => todayForm({ width, height: 744, factor }))
    expect(forms(928)).toEqual(['wide', 'wide', 'medium', 'medium', 'narrow', 'narrow'])
    expect(forms(768)).toEqual(['medium', 'medium', 'medium', 'medium', 'narrow', 'narrow'])
    expect(forms(599)).toEqual(Array(6).fill('narrow'))
  })
  it('the edges of each form', () => {
    expect([879, 880].map((width) => todayForm({ width, height: 600, factor: 1 }))).toEqual(['medium', 'wide'])
    expect([599, 600].map((width) => todayForm({ width, height: 600, factor: 1 }))).toEqual(['narrow', 'medium'])
  })
})

it('the total text factor never passes 2', () => {
  expect(totalTextFactor(1, 1)).toBe(1)
  expect(totalTextFactor(1.25, 1)).toBe(1.25)
  expect(totalTextFactor(1, 1.35)).toBe(1.35)
  expect(totalTextFactor(1, 3.12)).toBe(2)
  expect(totalTextFactor(1.5, 2)).toBe(2)
})

describe('todayMetrics', () => {
  it('sizes for the wall, and for reading from close by', () => {
    expect(metrics().size).toMatchObject({ date: 40, clock: 56, chip: 22, chipDetail: 20, label: 24, cardTitle: 40, time: 24, title: 28, second: 22, heading: 22, footer: 22 })
    const narrow = metrics({ width: 393 })
    expect(narrow.size).toMatchObject({ date: 28, chip: 17, chipDetail: 15, label: 17, cardTitle: 28, time: 17, title: 20, second: 17, heading: 17, footer: 17 })
    expect(narrow.clockSize).toBe(0)
    expect([metrics().avatar, metrics().cardAvatar, narrow.avatar, narrow.cardAvatar]).toEqual([36, 48, 28, 36])
    // A phone in landscape has the medium form in the small sizes, and no clock.
    const phone = metrics({ width: 852, height: 340, isPad: false })
    expect([phone.form, phone.size, phone.clockSize]).toEqual(['medium', narrow.size, 0])
  })
  it('fixed heights grow with the text, the clock up to 1.25 and the date up to 1.5', () => {
    const at = (factor: number, width = 928) => metrics({ factor, width })
    expect([at(1).row.minHeight, at(1.25).row.minHeight, at(1.5).row.minHeight]).toEqual([60, 75, 90])
    expect([at(1).footerHeight, at(1.25).footerHeight]).toEqual([46, 58])
    expect([at(1).clockSize, at(1.25).clockSize, at(1.5).clockSize]).toEqual([56, 70, 70])
    expect([at(1.25).avatar, at(1.5).avatar, at(2).avatar]).toEqual([45, 54, 42])
    expect([at(1.25).dateSize, at(1.5).dateSize, at(2).dateSize]).toEqual([50, 60, 42])
  })
  it('"roomy" gives rows and gaps more air', () => {
    const roomy = metrics({ spacing: 'roomy' })
    expect([roomy.gap, roomy.row.minHeight, roomy.row.paddingVertical, roomy.chip.minHeight]).toEqual([12, 72, 9, 53])
  })
  it('a countdown row is high enough to tap and grows with the text, but not with "roomy"', () => {
    const rows = (over: Partial<MetricsInput>) => [metrics(over).countdownRow, metrics({ ...over, isPad: false }).countdownRow]
    expect(rows({})).toEqual([48, 44])
    expect(rows({ spacing: 'roomy' })).toEqual([48, 44])
    expect(rows({ factor: 1.5 })).toEqual([72, 66])
    expect(rows({ factor: 0.82 })).toEqual([48, 44])
  })
  it('every target is at least 44 high, with the smallest Dynamic Type too', () => {
    for (const width of [320, 393, 507, 678, 768, 928, 1270]) for (const isPad of [true, false]) for (const factor of [0.82, 1, 2]) {
      const m = metrics({ width, isPad, factor })
      expect(Math.min(m.row.minHeight, m.now.minHeight, m.chip.minHeight, m.footerHeight)).toBeGreaterThanOrEqual(44)
    }
  })
  it('the column of times holds the longest time and "All day", and is narrower with 24 hours', () => {
    const [h12, h24] = [metrics(), metrics({ times: ['22:30'] })]
    expect(h12.timeColumn).toBeGreaterThanOrEqual(104)
    expect(h12.timeColumn).toBeLessThan(118)
    expect(h24.timeColumn).toBeLessThan(h12.timeColumn - 15)
  })
  it('the time goes above the title only where the two do not fit side by side; the largest text is never cut', () => {
    expect(metrics({ width: 375 })).toMatchObject({ stacked: false, uncut: false })
    expect(metrics({ width: 320 })).toMatchObject({ stacked: true, uncut: false })
    expect(metrics({ width: 320, factor: 1.25 })).toMatchObject({ stacked: true, uncut: true })
    expect(metrics({ width: 768, factor: 2 })).toMatchObject({ stacked: false, uncut: true })
  })
  it("a tile's padding is smaller beside the agenda on the wall, so that four tiles fit", () => {
    const padding = (width: number, height: number) => metrics({ width, height }).tile.paddingVertical
    expect([padding(928, 744), padding(768, 954), padding(393, 710)]).toEqual([12, 14, 12])
  })

  it('the tiles get the column of the design', () => {
    expect([metrics().tileColumn, metrics({ width: 1199 }).tileColumn, metrics({ width: 1200 }).tileColumn]).toEqual([332, 332, 400])
  })
})

describe('unitHeights: the design, before anything is measured', () => {
  const m = metrics()
  // The agenda beside the tiles.
  const h = unitHeights(m, 528)
  it('one line', () => {
    expect(h.chips([{ title: 'Grandma is visiting', detail: true }, { title: 'Library books due', detail: false }])).toBe(62)
    expect(h.chips([{ title: 'No school', detail: false }])).toBe(44)
    expect(h.running({ title: 'Piano lesson', avatars: 1 })).toBe(74)
    expect(h.card({ title: 'Soccer practice', avatars: 2 }, true)).toBe(161)
    expect(h.row({ title: 'Swim class', avatars: 1 })).toBe(60)
    expect(h.dayRow({ title: 'Dentist', avatars: 1 })).toBe(94)
    expect(h.calm()).toBe(152)
    expect(h.unreadCard()).toBe(134)
    expect(h.unreadLine()).toBe(44)
  })
  it('stacked, the button that tries again stands below the words, so the line is as high as both', () => {
    const m = metrics({ width: 438, factor: 2 })
    expect(m.stacked).toBe(true)
    // So wide that the words take one line either way: only where the button stands differs.
    const height = (stacked: boolean) => unitHeights({ ...m, stacked }, 2000).unreadLine()
    expect(height(true) - height(false)).toBeGreaterThan(20)
  })
  it('a long title takes two lines, never three', () => {
    expect(h.row({ title: 'Parent-teacher conference', avatars: 2 })).toBe(80)
    expect(h.row({ title: 'Pick up the cousins at the airport and drive them home', avatars: 1 })).toBe(80)
    expect(h.card({ title: 'Regional science fair, setting up the volcano and the posters', avatars: 3 }, true)).toBe(209)
  })
})

describe('planAgenda', () => {
  const plan = (over: Partial<Parameters<typeof planAgenda>[0]> = {}) =>
    planAgenda({ form: 'wide', available: 600, footer: 55, fixed: 231, running: [74], rows: [60, 60, 60, 60, 60, 60], gap: 8, ...over })
  it('shows the whole rows that fit', () => {
    // 231 + 74 + 8 + 8 = 321, so 279 are left.
    expect(plan()).toEqual({ scroll: false, running: 1, rows: 4 })
    expect(plan({ available: 621 })).toMatchObject({ rows: 5 })
    expect(plan({ available: 620 })).toMatchObject({ rows: 4 })
    expect(plan({ rows: [] })).toMatchObject({ rows: 0 })
  })
  it('never more than two running events, and only one where the second does not fit', () => {
    expect(plan({ running: [74, 74, 74] })).toMatchObject({ scroll: false, running: 2 })
    expect(plan({ running: [74, 74], available: 390 })).toEqual({ scroll: false, running: 1, rows: 1 })
  })
  it('scrolls as a whole when the card does not fit, and in the medium form below 420', () => {
    expect(plan({ available: 230 })).toEqual({ scroll: true, running: 1, rows: 6 })
    expect(plan({ available: 300, running: [74, 74, 74] })).toEqual({ scroll: true, running: 2, rows: 6 })
    expect(plan({ form: 'medium', available: MIN_AGENDA_HEIGHT - 56 }).scroll).toBe(true)
    expect(plan({ form: 'medium', available: MIN_AGENDA_HEIGHT - 55 }).scroll).toBe(false)
    expect(plan({ available: MIN_AGENDA_HEIGHT - 56 }).scroll).toBe(false)
  })
  it('the narrow form always scrolls', () => {
    expect(plan({ form: 'narrow', available: 5000 }).scroll).toBe(true)
  })
})

describe('tiles', () => {
  it('a button is a 44 pt target, 52 pt where it is read from across the room, and grows with the text', () => {
    expect(metrics().tile.button).toBe(52)
    expect(metrics({ isPad: false, width: 393, height: 710 }).tile.button).toBe(44)
    expect(metrics({ factor: 1.25 }).tile.button).toBe(65)
    expect(metrics({ factor: 0.82 }).tile.button).toBe(52)
  })

  it('a button goes below the words of its tile when its heading or its line would not fit beside it', () => {
    const add = { text: 'Add', icon: true }
    const groceries = (words: string, size: number) => [{ text: 'Groceries', size: 20, icon: true }, { text: words, size }]
    const wall = metrics()
    expect(buttonBelow(wall, 332, groceries('Nothing to buy', wall.size.message), add)).toBe(false)
    expect(buttonBelow(wall, 332, groceries('128 to buy', wall.size.count), add)).toBe(false)
    // On a 320 pt window with the largest text the number is short, the heading is not.
    const phone = metrics({ width: 320, height: 768, factor: 2, isPad: false })
    expect(buttonBelow(phone, 288, [{ text: '7', size: phone.size.count }], add)).toBe(false)
    expect(buttonBelow(phone, 288, groceries('7', phone.size.count), add)).toBe(true)
  })

  it('beside the agenda: a column that is higher than the room makes the page longer by what it lacks', () => {
    const m = metrics()
    const room = 744 - m.top - m.headerHeight - m.gap - 20
    expect(tileColumnRoom(m, 744, 20, 0)).toEqual({ room, over: 0 })
    expect(tileColumnRoom(m, 744, 20, room)).toEqual({ room, over: 0 })
    // Rounding in a measured height is no reason to scroll.
    expect(tileColumnRoom(m, 744, 20, room + 0.4).over).toBe(0)
    expect(tileColumnRoom(m, 744, 20, room + 37).over).toBe(37)
  })
})

describe('textWidth', () => {
  // Measured with the system font (bold at 40, semibold at 24).
  it.each([
    ['Wednesday, September 29', 40, 496.9],
    ['Wed, September 29', 40, 364.3],
    ['Wed, Sep 29', 40, 230.8],
    ['Thursday, May 13', 40, 320.9],
    ['10:30 PM', 24, 103.9],
    ['All day', 24, 73],
    ['1 more later, 3 earlier: see the whole day', 24, 429.4],
  ])('%s: not less than it is, and at most a tenth more', (text, size, real) => {
    expect(textWidth(text, size)).toBeGreaterThanOrEqual(real)
    expect(textWidth(text, size)).toBeLessThan(real * 1.1)
  })
  it('the first form that fits, the last when none does', () => {
    const forms = ['Wednesday, September 29', 'Wed, September 29', 'Wed, Sep 29']
    expect([800, 400, 260, 10].map((w) => firstThatFits(forms, 40, w))).toEqual([forms[0], forms[1], forms[2], forms[2]])
  })
  it('lines', () => {
    expect(textLines('Swim class', 28, 300)).toBe(1)
    expect(textLines('Parent-teacher conference', 28, 300)).toBe(2)
    expect(textLines('one two three four five six seven eight nine', 28, 100, 2)).toBe(2)
    expect(textLines('Donaudampfschifffahrtsgesellschaft', 28, 200)).toBeGreaterThan(2)
    expect(textLines('', 28, 200)).toBe(1)
  })
})

describe('buttonsStacked', () => {
  const both = ['Plan it', 'Another idea']

  it('keeps the two buttons of a suggestion side by side on the wall, and stacks them with larger text', () => {
    expect(buttonsStacked(metrics(), 332, both)).toBe(false)
    expect(buttonsStacked(metrics({ factor: 1.25 }), 332, both)).toBe(true)
  })

  it('leaves them side by side on a phone, and stacks them on a narrow one with large text', () => {
    expect(buttonsStacked(metrics({ width: 393, height: 750, isPad: false }), 361, both)).toBe(false)
    expect(buttonsStacked(metrics({ width: 320, height: 640, factor: 1.6, isPad: false }), 288, both)).toBe(true)
  })
})

describe('the button to More on an iPhone', () => {
  // Width and height of the page: without the status bar and the tab bar, and on its side without the Dynamic Island.
  const PHONES = [
    ['375 upright', 375, 580],
    ['393 upright', 393, 710],
    ['430 upright', 430, 790],
    ['375 on its side', 667 - 118, 300],
    ['393 on its side', 852 - 118, 320],
    ['430 on its side', 932 - 118, 360],
  ] as const
  // Seven years, so that each date meets each weekday.
  const DAYS = Array.from({ length: 7 * 366 }, (_, i) => dayKeyForms(new Date(Date.UTC(2028, 0, 1 + i)).toISOString().slice(0, 10)))
  const FACTORS = [0.85, 1, 1.15, 1.35, 1.5, 1.75, 2]
  const place = (width: number, height: number, factor: number) => {
    const m = metrics({ width, height, factor, isPad: false })
    const pageWidth = width - 2 * m.side
    const below = moreBelowDate(m, pageWidth)
    return { below, dateSize: m.dateSize, room: pageWidth - (below ? 0 : moreButtonRoom(m.factor)) }
  }

  it('no day of the year is wider than the one that decides', () => {
    const width = Math.max(...DAYS.map(([, , short]) => textWidth(short, 28)))
    expect(textWidth(WIDEST_DATE, 28)).toBeCloseTo(width, 5)
  })

  it.each(PHONES)('%s: at every text size each day of the year fits beside the button, or above it', (_, width, height) => {
    for (const factor of FACTORS) {
      const { dateSize, room } = place(width, height, factor)
      for (const forms of DAYS) expect(textWidth(firstThatFits(forms, dateSize, room), dateSize), `${forms[2]} at ${factor}`).toBeLessThanOrEqual(room)
    }
  })

  it('stands beside the date, and below it only upright with larger text', () => {
    const below = Object.fromEntries(PHONES.map(([name, width, height]) => [name, FACTORS.filter((factor) => place(width, height, factor).below)]))
    expect(below).toEqual({
      '375 upright': [1.35, 1.5, 1.75, 2],
      '393 upright': [1.35, 1.5, 1.75, 2],
      '430 upright': [1.5, 1.75, 2],
      '375 on its side': [],
      '393 on its side': [],
      '430 on its side': [],
    })
  })
})
