import { describe, expect, it } from 'vitest'
import { unfoldLines } from './unfold'

describe('R3.1 line unfolding', () => {
  it('joins a CRLF fold (the space is removed)', () => {
    expect(unfoldLines('SUMMARY:This is a very long\r\n  title that goes on\r\nUID:1')).toEqual([
      'SUMMARY:This is a very long title that goes on',
      'UID:1',
    ])
  })

  it('joins an LF fold and a tab fold', () => {
    expect(unfoldLines('SUMMARY:ab\n cd\n\tef\nUID:1')).toEqual(['SUMMARY:abcdef', 'UID:1'])
  })

  it('accepts a lone CR as a line end', () => {
    expect(unfoldLines('A:1\rB:2\r C')).toEqual(['A:1', 'B:2C'])
  })

  it('folds in the middle of a word', () => {
    expect(unfoldLines('DESCRIPTION:Hel\r\n lo wor\r\n ld')).toEqual(['DESCRIPTION:Hello world'])
  })

  it('handles CRLF and LF files the same', () => {
    const lf = 'BEGIN:VCALENDAR\nSUMMARY:a\n b\nEND:VCALENDAR\n'
    expect(unfoldLines(lf)).toEqual(unfoldLines(lf.replaceAll('\n', '\r\n')))
  })

  it('drops blank lines and a leading byte order mark', () => {
    expect(unfoldLines('\uFEFFA:1\r\n\r\nB:2\r\n')).toEqual(['A:1', 'B:2'])
  })

  it('handles a line of a million characters without trouble', () => {
    const long = `X:${'a'.repeat(1_000_000)}`
    const folded = long.replace(/(.{75})/g, '$1\r\n ')
    expect(unfoldLines(folded)).toEqual([long])
  })
})
