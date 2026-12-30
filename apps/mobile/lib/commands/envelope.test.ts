/** What arrives from another process is not trusted: only a whole, known and well-formed envelope becomes a command. */
import { describe, expect, it } from 'vitest'
import { MAX_ENVELOPE_CHARS, readEnvelope, readText } from './envelope'
import type { Envelope } from './types'

const good: Envelope = {
  version: 1,
  id: 'E621E1F8-C36C-495A-93FC-0C247A3E6E5F',
  command: { kind: 'grocery.add', items: 'Milk and eggs' },
  createdAt: '2026-12-29T15:04:05Z',
  timeZone: 'America/New_York',
  source: 'siri',
  locked: false,
  voiceOnly: null,
}
const CHAR = String.fromCharCode

describe('readEnvelope', () => {
  it('takes an object, or the text of one from a queue file', () => {
    expect(readEnvelope(good)).toEqual({ ok: true, envelope: good })
    expect(readEnvelope(JSON.stringify(good))).toEqual({ ok: true, envelope: good })
  })

  it('keeps the fields it knows and drops the rest', () => {
    expect(readEnvelope({ ...good, pin: '1234', __proto__: { locked: true } })).toEqual({ ok: true, envelope: good })
  })

  it('reads what the platform cannot tell as unknown', () => {
    const { locked: _l, voiceOnly: _v, ...rest } = good
    expect(readEnvelope(rest)).toEqual({ ok: true, envelope: { ...good, locked: null, voiceOnly: null } })
  })

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['a number', 7],
    ['an array', [good]],
    ['text that is not JSON', '{"version":1,'],
    ['text that is too long', JSON.stringify({ ...good, extra: 'x'.repeat(MAX_ENVELOPE_CHARS) })],
    ['no id', { ...good, id: undefined }],
    ['an id that is not a UUID', { ...good, id: 'milk' }],
    ['an id with something behind it', { ...good, id: `${good.id}\n` }],
    ['no command', { ...good, command: undefined }],
    ['a command that is text', { ...good, command: 'grocery.add' }],
    ['no time', { ...good, createdAt: undefined }],
    ['a time that is a number', { ...good, createdAt: 5 }],
    ['a day that does not exist', { ...good, createdAt: '2026-13-41T15:04:05Z' }],
    ['a time without its zone', { ...good, createdAt: '2026-12-29T15:04:05' }],
    ['a time zone with other characters', { ...good, timeZone: 'America/New York; x' }],
    ['a time zone that does not exist', { ...good, timeZone: 'Foo/Bar' }],
    ['a time zone that is empty', { ...good, timeZone: '' }],
    ['a time zone that is too long', { ...good, timeZone: 'A'.repeat(65) }],
    ['an unknown source', { ...good, source: 'telnet' }],
    ['a lock state that is text', { ...good, locked: 'false' }],
    ['a voice state that is a number', { ...good, voiceOnly: 0 }],
  ])('refuses %s', (_name, input) => {
    expect(readEnvelope(input)).toEqual({ ok: false, reason: 'malformed' })
  })

  it.each([0, 2, '1', null, undefined])('refuses version %s', (version) => {
    expect(readEnvelope({ ...good, version })).toEqual({ ok: false, reason: 'unknown' })
  })

  it.each(['grocery.delete', 'constructor', 'toString', '__proto__', '', 5, undefined])('refuses the kind %s', (kind) => {
    expect(readEnvelope({ ...good, command: { kind, items: 'milk' } })).toEqual({ ok: false, reason: 'unknown' })
  })
})

describe('readText', () => {
  it('takes text, with line breaks and tabs', () => {
    expect(readText('milk\neggs\tand tea', 50)).toEqual({ ok: true, text: 'milk\neggs\tand tea' })
    expect(readText('crème fraîche 🥛', 50)).toEqual({ ok: true, text: 'crème fraîche 🥛' })
  })

  it('takes out the marks that only turn the direction of writing', () => {
    expect(readText(`${CHAR(0x2067)}milk${CHAR(0x2069)} ${CHAR(0x202e)}eggs`, 50)).toEqual({ ok: true, text: 'milk eggs' })
  })

  it('refuses text that is too long, before anything else looks at it', () => {
    expect(readText('x'.repeat(50), 50).ok).toBe(true)
    expect(readText('x'.repeat(51), 50)).toEqual({ ok: false, reason: 'long' })
  })

  it.each<[string, unknown]>([
    ['NUL', `mi${CHAR(0)}lk`],
    ['an escape', `mi${CHAR(27)}[2Jlk`],
    ['DEL', `milk${CHAR(127)}`],
    ['a C1 control', `milk${CHAR(0x85)}`],
    ['half of a character', `milk ${CHAR(0xd83e)}`],
    ['a number', 5],
    ['an array', ['milk']],
    ['nothing', undefined],
  ])('refuses %s', (_name, value) => {
    expect(readText(value, 50)).toEqual({ ok: false, reason: 'bad' })
  })
})
