import { describe, expect, it } from 'vitest'
import { formatHHmm, type TimeFormatPreference } from '../dates'
import { cardDetail, cardSentence, dayHeading, dayOfText, footerForms, nextLabel, rowSentence, rowTime, rowWhen, spanText, untilText, type WordedEvent } from './words'

const as = (pref: TimeFormatPreference) => (v: string) => formatHHmm(v, pref, { locale: 'en-US' })
const [h12, h24] = [as('12h'), as('24h')]
const event = (over: Partial<WordedEvent> = {}): WordedEvent => ({
  id: 'e',
  title: 'Soccer practice',
  start_time: '2027-05-13T16:00:00',
  end_time: '2027-05-13T17:30:00',
  ...over,
})

describe('nextLabel', () => {
  const now = Date.UTC(2027, 4, 13, 19, 12)
  it.each([
    [48, 'Next, in 48 minutes'],
    [1, 'Next, in 1 minute'],
    [60, 'Next, in 1 hour'],
    [61, 'Next, in 1 hour 1 minute'],
    [75, 'Next, in 1 hour 15 minutes'],
    [150, 'Next, in 2 hours 30 minutes'],
    [0, 'Next, now'],
  ])('%d minutes', (minutes, text) => expect(nextLabel(now + minutes * 60_000, now)).toBe(text))
  it('part of a minute counts as one, so it never says "in 0 minutes"', () => {
    expect(nextLabel(now + 20_000, now)).toBe('Next, in 1 minute')
  })
})

describe('times', () => {
  it('a span says AM or PM once when both are the same, in 12 and 24 hours', () => {
    expect(spanText(event(), h12)).toBe('4:00 to 5:30 PM')
    expect(spanText(event(), h24)).toBe('16:00 to 17:30')
    expect(spanText(event({ start_time: '2027-05-13T11:30:00', end_time: '2027-05-13T13:00:00' }), h12)).toBe('11:30 AM to 1:00 PM')
    expect(spanText(event({ end_time: undefined }), h12)).toBe('4:00 PM')
  })
  it('a span names the day only when it is longer than the night', () => {
    expect(spanText(event({ start_time: '2027-05-13T21:00:00', end_time: '2027-05-14T01:00:00' }), h12)).toBe('9:00 PM to 1:00 AM')
    expect(spanText(event({ end_time: '2027-05-15T17:00:00' }), h12)).toBe('4:00 PM to Saturday, May 15, 5:00 PM')
  })
  it('until when a running event goes on', () => {
    expect(untilText(event(), '2027-05-13', h12)).toBe('until 5:30 PM')
    expect(untilText(event(), '2027-05-13', h24)).toBe('until 17:30')
    expect(untilText(event({ end_time: '2027-05-14T01:00:00' }), '2027-05-13', h12)).toBe('until tomorrow, 1:00 AM')
    expect(untilText(event({ end_time: '2027-05-14T01:00:00' }), '2027-05-14', h12)).toBe('until 1:00 AM')
    expect(untilText(event({ end_time: '2027-05-16T17:00:00' }), '2027-05-13', h12)).toBe('until Sunday, May 16, 5:00 PM')
    expect(untilText(event({ end_time: null }), '2027-05-13', h12)).toBe('since 4:00 PM')
  })
  it('a row', () => {
    expect([rowTime(event(), false, h12), rowTime(event(), false, h24), rowTime(event(), true, h12)]).toEqual(['4:00 PM', '16:00', 'All day'])
  })
})

it('days', () => {
  expect(dayHeading('2027-05-14', '2027-05-13')).toBe('Tomorrow')
  expect(dayHeading('2027-05-18', '2027-05-13')).toBe('Tuesday, May 18')
  expect(dayHeading('2028-01-01', '2027-12-31')).toBe('Tomorrow')
  expect([dayOfText(2, 4), dayOfText(1, 1)]).toEqual(['day 2 of 4', null])
})

describe('labels for VoiceOver', () => {
  const people = { members: { name: 'Leo and Robin' }, assignees: [{ name: 'Leo' }, { name: 'Robin' }] }
  it('the card says who it is for, in words', () => {
    const full = event({ location: 'North field', ...people })
    expect(cardDetail({ kind: 'next', event: full, start: 0 }, h12)).toBe('4:00 to 5:30 PM, North field')
    expect(cardSentence({ kind: 'next', event: full, start: 0 }, h12)).toBe('Soccer practice, 4:00 to 5:30 PM, North field, for Leo and Robin')
    // The label of a running event has said until when.
    expect(cardDetail({ kind: 'now', event: full }, h12)).toBe('North field')
    expect(cardSentence({ kind: 'now', event: event() }, h12)).toBe('Soccer practice')
  })
  it('a row reads as in the calendar\'s list, the calendar\'s name once', () => {
    expect(rowSentence(event({ location: 'North field', ...people }), rowWhen(event(), false, h12))).toBe('Soccer practice, 4:00 to 5:30 PM, at North field, Leo and Robin')
    expect(rowSentence(event({ members: { name: 'School' }, sourceName: 'School' }), 'All day')).toBe('Soccer practice, All day, School')
    expect(rowSentence(event({ members: { name: 'Family' }, sourceName: 'Work' }), 'All day')).toBe('Soccer practice, All day, Family, Work')
  })
})

describe('footerForms', () => {
  const counts = { now: 0, later: 0, earlier: 0, any: true }
  it('counts what is not shown, and says where the rest is', () => {
    expect(footerForms({ ...counts, later: 1, earlier: 3 }, false)).toEqual(['1 more later, 3 earlier: see the whole day', '1 more later, 3 earlier: whole day', '1 more later, 3 earlier'])
    expect(footerForms({ ...counts, later: 2, earlier: 3 }, true)).toEqual(['2 more later, 3 earlier: whole day', '2 more later, 3 earlier'])
    expect(footerForms({ ...counts, earlier: 3 }, false)[2]).toBe('3 earlier')
    expect(footerForms({ ...counts, now: 1, later: 2 }, false)[2]).toBe('1 more now, 2 later')
  })
  it('without anything to count', () => {
    expect(footerForms(counts, false)).toEqual(['See the whole day'])
    expect(footerForms({ ...counts, any: false }, false)).toEqual(['See the calendar'])
  })
})
