import { describe, expect, it } from 'vitest'
import { TASK_PICTURES, TASK_PICTURE_GROUPS, pictureFrom, pictureName, pictureOption, picturesIn, suggestPicture, taskPicture } from './task-picture'

/** One picture each, however many code points it has. */
const WHOLE = {
  plain: '🦷',
  'with a variation selector': '🛏️',
  'with a skin tone': '👍🏽',
  'joined (a family with skin tones)': '👨🏽‍👩🏽‍👧🏽‍👦🏽',
  'joined with a heart': '👩‍❤️‍👨',
  'joined with a sign': '🧜🏿‍♀️',
  'joined with a colour': '🐈‍⬛',
  flag: '🇳🇿',
  'flag of tags': '🏴󠁧󠁢󠁥󠁮󠁧󠁿',
  keycap: '1️⃣',
  'pirate flag': '🏴‍☠️',
}

describe('one emoji', () => {
  it.each(Object.entries(WHOLE))('%s is one picture, kept as it is', (_name, emoji) => {
    expect(picturesIn(emoji)).toEqual([emoji])
    expect(taskPicture(emoji)).toBe(emoji)
    // The grapheme rules of the platform, where there are any, agree.
    expect([...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(emoji)]).toHaveLength(1)
  })

  it('takes a run of them apart without cutting one', () => {
    const all = Object.values(WHOLE)
    expect(picturesIn(all.join(''))).toEqual(all)
    expect(picturesIn(`a ${all.join(' b ')} c`)).toEqual(all)
    expect(picturesIn('🇳🇿🇫🇷')).toEqual(['🇳🇿', '🇫🇷'])
  })

  it('spells a picture that is drawn as text by default so that it is drawn in colour', () => {
    expect(pictureFrom('❤')).toBe('❤️')
    expect(pictureFrom('✏\uFE0E')).toBe('✏️')
    expect(pictureFrom('⚽\uFE0F')).toBe('⚽')
    expect(taskPicture('🗑')).toBe('🗑️')
  })
})

describe('pictureFrom (what was typed or pasted)', () => {
  it('is the last emoji, so a new one replaces the old one', () => {
    expect(pictureFrom('🦷🐶')).toBe('🐶')
    expect(pictureFrom('🦷 Brush teeth')).toBe('🦷')
    expect(pictureFrom('👍🏽👨🏽‍👩🏽‍👧🏽‍👦🏽')).toBe('👨🏽‍👩🏽‍👧🏽‍👦🏽')
  })

  it.each([['nothing', ''], ['letters', 'abc'], ['digits', '12 #*'], ['a lone skin tone', '🏽'], ['half a flag', '🇳'], ['a lone joiner', '\u200D'], ['a lone selector', '\uFE0F'], ['half a character', '\uD83E']])(
    'is null for %s',
    (_name, text) => {
      expect(pictureFrom(text)).toBeNull()
    }
  )

  it('leaves out a joiner with nothing after it, and a flag of tags without its end', () => {
    expect(pictureFrom('👩\u200D')).toBe('👩')
    expect(pictureFrom('🏴\u{E0067}\u{E0062}')).toBe('🏴')
  })

  it('refuses one that is too long to store', () => {
    expect(pictureFrom(Array.from({ length: 20 }, () => '👩').join('\u200D'))).toBeNull()
  })
})

describe('taskPicture (what a screen draws for a stored value)', () => {
  it.each([[null], [undefined], [''], ['abc'], ['🦷🐶'], ['🦷 '], ['Teeth 🦷'], ['5'], ['🦷'.repeat(40)]])('%j is no picture', (icon) => {
    expect(taskPicture(icon)).toBeNull()
  })
})

describe('the pictures the form offers', () => {
  it('are at least 30, each one emoji in its usual spelling, with its own picture and name', () => {
    expect(TASK_PICTURES.length).toBeGreaterThanOrEqual(30)
    for (const o of TASK_PICTURES) {
      expect(taskPicture(o.picture), o.name).toBe(o.picture)
      expect(o.words.every((w) => w === w.toLowerCase().trim() && w !== ''), o.name).toBe(true)
    }
    expect(new Set(TASK_PICTURES.map((o) => o.picture)).size).toBe(TASK_PICTURES.length)
    expect(new Set(TASK_PICTURES.map((o) => o.name)).size).toBe(TASK_PICTURES.length)
    expect(new Set(TASK_PICTURE_GROUPS.map((g) => g.title)).size).toBe(TASK_PICTURE_GROUPS.length)
  })

  it('no word belongs to two pictures', () => {
    const words = TASK_PICTURES.flatMap((o) => o.words)
    expect(words.filter((w, i) => words.indexOf(w) !== i)).toEqual([])
  })

  it('have a spoken name; any other emoji is read by VoiceOver itself', () => {
    expect(pictureName('🪥')).toBe('Toothbrush')
    expect(pictureName('🦖')).toBe('🦖')
    expect(pictureOption(null)).toBeUndefined()
  })
})

describe('suggestPicture', () => {
  it.each([
    ['Brush teeth', '🪥'],
    ['BRUSH YOUR TEETH!', '🪥'],
    ['Make your bed', '🛏️'],
    ['Go to bed', '🌙'],
    ['Do the dishes', '🍽️'],
    ['Feed the dog', '🐶'],
    ['Walk the dog', '🦮'],
    ['Water the plants', '🪴'],
    ['Homework', '✏️'],
    ['Fold laundry', '🧺'],
    ['Put away toys', '🧸'],
    ['Take out the trash', '🗑️'],
    ['Bath time', '🛁'],
    ['Shoes on', '👟'],
    ['Practice piano', '🎹'],
  ])('%s: %s', (title, picture) => {
    expect(suggestPicture(title)?.picture).toBe(picture)
  })

  it.each([[''], ['   '], ['Call Grandma'], ['Embed the video'], ['Catalog'], ['🦷'], ['Zähne putzen']])('%j: nothing (whole words only)', (title) => {
    expect(suggestPicture(title)).toBeNull()
  })
})
