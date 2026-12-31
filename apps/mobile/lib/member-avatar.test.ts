import { describe, expect, it } from 'vitest'
import { AVATAR_CHOICES, avatarEmoji, avatarName, avatarValue, memberInitial, parseAvatar } from './member-avatar'

describe('parseAvatar: what members.avatar_url holds', () => {
  it.each([
    ['emoji:🦊', '🦊'],
    ['emoji:👩🏽‍🚀', '👩🏽‍🚀'],
    ['emoji:🇨🇭', '🇨🇭'],
    // One drawn as text without being asked gets the "as a picture" mark.
    ['emoji:❤', '❤️'],
  ])('%s gives the emoji', (stored, emoji) => {
    expect(parseAvatar(stored)).toEqual({ kind: 'emoji', value: emoji })
    expect(avatarEmoji(stored)).toBe(emoji)
  })

  it.each([
    null,
    undefined,
    '',
    'emoji:',
    '🦊',
    'EMOJI:🦊',
    'icon:🦊',
    'emoji: 🦊',
    'emoji:🦊 ',
    'emoji:🦊🐼',
    'emoji:a',
    'emoji:1',
    'emoji:Robert',
    'emoji:https://example.invalid/a.png',
    'https://example.invalid/a.png',
    'file:///var/mobile/a.png',
    'data:image/png;base64,AAAA',
    `emoji:${'🦊'.repeat(100_000)}`,
    `emoji:${'x'.repeat(100_000)}`,
    42,
  ])('%.40s gives no picture', (stored) => {
    expect(parseAvatar(stored)).toEqual({ kind: 'none' })
    expect(avatarEmoji(stored)).toBeNull()
  })

  it('avatarValue stores one emoji with the prefix, and nothing else', () => {
    expect(avatarValue('🦊')).toBe('emoji:🦊')
    for (const bad of ['', 'ab', '🦊🐼', 'emoji:🦊', ' 🦊']) expect(avatarValue(bad), bad).toBeNull()
  })
})

describe('AVATAR_CHOICES: the pictures the picker offers', () => {
  it('is about 40, each emoji and each spoken name once', () => {
    expect(AVATAR_CHOICES.length).toBeGreaterThanOrEqual(36)
    expect(AVATAR_CHOICES.length).toBeLessThanOrEqual(44)
    expect(new Set(AVATAR_CHOICES.map((c) => c.emoji)).size).toBe(AVATAR_CHOICES.length)
    expect(new Set(AVATAR_CHOICES.map((c) => c.name)).size).toBe(AVATAR_CHOICES.length)
  })

  it('every one is a single code point that iPadOS 17 can draw, and reads back as it was chosen', () => {
    for (const { emoji, name } of AVATAR_CHOICES) {
      expect(name.trim(), emoji).not.toBe('')
      // No joined sequence, skin tone or variation selector, and nothing from the newest emoji block.
      expect([...emoji], name).toHaveLength(1)
      expect(emoji.codePointAt(0)!, name).toBeLessThan(0x1fa00)
      expect(avatarEmoji(avatarValue(emoji)), name).toBe(emoji)
      expect(avatarName(emoji)).toBe(name)
    }
  })

  it('an emoji from elsewhere is spoken by itself', () => {
    expect(avatarName('🚀')).toBe('🚀')
  })
})

describe('memberInitial: the letter shown without a picture', () => {
  it.each([
    ['bo', 'B'],
    [' ann', 'A'],
    ['', '?'],
    ['   ', '?'],
    ['🦊 Fox', '🦊'],
  ])('%j gives %s', (name, letter) => {
    expect(memberInitial(name)).toBe(letter)
  })
})
