/**
 * The picture of a task (#247): one emoji, so that a child who cannot read yet
 * can use the chore chart. Pure, with no react-native import.
 *
 * - picturesIn / pictureFrom: which emoji a text holds, whole: a skin tone, a
 *   joined emoji (a family) or a flag is one picture, never half of one.
 * - taskPicture: what a screen may draw for a stored tasks.icon.
 * - TASK_PICTURES: the pictures the form offers, with a spoken name each.
 * - suggestPicture: a picture for a title, by its words. The form offers it and
 *   never sets it by itself.
 *
 * Emoji are read with Unicode property escapes, which Hermes supports, and not
 * with Intl.Segmenter, which it does not have. Every emoji offered here is in
 * Unicode 13 or older, so iOS 15 can draw it.
 */

/** The longest stored picture, in code points (the CHECK on tasks.icon, schema v13). */
const MAX_CODE_POINTS = 32

const PICTOGRAPH = /^\p{Extended_Pictographic}$/u
/** Drawn as a colour picture without being asked to. The others (a heart, a bin) need VARIATION_16. */
const COLOUR_BY_DEFAULT = /^\p{Emoji_Presentation}$/u
const SKIN_TONE = /^[\u{1F3FB}-\u{1F3FF}]$/u
const REGIONAL = /^[\u{1F1E6}-\u{1F1FF}]$/u
const TAG = /^[\u{E0020}-\u{E007E}]$/u
const TAG_END = '\u{E007F}'
const KEYCAP_BASE = /^[0-9#*]$/
const KEYCAP = '\u20E3'
const JOINER = '\u200D'
/** "Draw it as text" and "draw it as a colour picture". */
const VARIATION_15 = '\uFE0E'
const VARIATION_16 = '\uFE0F'

/** The emoji that starts at `start` (its text in the usual spelling, and where it ends), or null. */
function readPicture(chars: readonly string[], start: number): { picture: string; end: number } | null {
  const first = chars[start]
  if (first === undefined) return null
  if (REGIONAL.test(first)) {
    const second = chars[start + 1]
    return second !== undefined && REGIONAL.test(second) ? { picture: first + second, end: start + 2 } : null
  }
  if (KEYCAP_BASE.test(first)) {
    const at = chars[start + 1] === VARIATION_16 ? start + 2 : start + 1
    return chars[at] === KEYCAP ? { picture: first + VARIATION_16 + KEYCAP, end: at + 1 } : null
  }

  let picture = ''
  let i = start
  for (;;) {
    const base = chars[i]
    if (base === undefined || !PICTOGRAPH.test(base)) break
    if (picture !== '') picture += JOINER
    picture += base
    i++
    if (chars[i] !== undefined && SKIN_TONE.test(chars[i])) picture += chars[i++]
    else {
      const marked = chars[i] === VARIATION_16 || chars[i] === VARIATION_15
      if (marked) i++
      if (!COLOUR_BY_DEFAULT.test(base)) picture += VARIATION_16
    }
    // The flags of England, Scotland and Wales: a black flag, tags and an end tag.
    let tags = i
    while (chars[tags] !== undefined && TAG.test(chars[tags])) tags++
    if (tags > i && chars[tags] === TAG_END) {
      picture += chars.slice(i, tags + 1).join('')
      i = tags + 1
    }
    // A joiner with nothing to join after it is left out.
    if (chars[i] !== JOINER || chars[i + 1] === undefined || !PICTOGRAPH.test(chars[i + 1])) break
    i++
  }
  return picture === '' ? null : { picture, end: i }
}

/** Every emoji in `text`, in order. */
export function picturesIn(text: string): string[] {
  const chars = [...text]
  const out: string[] = []
  for (let i = 0; i < chars.length; ) {
    const read = readPicture(chars, i)
    if (read && [...read.picture].length <= MAX_CODE_POINTS) out.push(read.picture)
    i = read ? read.end : i + 1
  }
  return out
}

/** The emoji a person just typed or pasted: the last one in `text`, or null when it holds none. */
export function pictureFrom(text: string): string | null {
  return picturesIn(text).at(-1) ?? null
}

/** What to draw for a stored tasks.icon: the picture when it is exactly one emoji, else null (no picture). */
export function taskPicture(icon: string | null | undefined): string | null {
  if (!icon) return null
  const chars = [...icon]
  if (chars.length > MAX_CODE_POINTS) return null
  const read = readPicture(chars, 0)
  return read && read.end === chars.length ? read.picture : null
}

export interface PictureOption {
  picture: string
  /** Spoken by VoiceOver. */
  name: string
  /** Words of a title that this picture fits, in lower case; a phrase counts only as a whole. */
  words: readonly string[]
}

export interface PictureGroup {
  title: string
  options: readonly PictureOption[]
}

/** 'a, b c' to ['a', 'b c']. */
const option = (picture: string, name: string, words: string): PictureOption => ({ picture, name, words: words.split(', ') })

export const TASK_PICTURE_GROUPS: readonly PictureGroup[] = [
  {
    title: 'Morning and bedtime',
    options: [
      option('🪥', 'Toothbrush', 'teeth, tooth, toothbrush, floss'),
      option('🛏️', 'Bed', 'bed, beds, sheets, bedding, pillow, bedroom'),
      option('👕', 'Clothes', 'dressed, clothes, shirt, outfit, pajamas, pyjamas'),
      option('👟', 'Shoes', 'shoes, shoe, sneakers, boots'),
      option('🧼', 'Soap', 'hands, soap, wash face, face'),
      option('🛁', 'Bath', 'bath, bathtub, tub, bathroom'),
      option('🚿', 'Shower', 'shower'),
      option('💇', 'Hair', 'hair, haircut'),
      option('🚽', 'Toilet', 'toilet, potty'),
      option('💊', 'Medicine', 'medicine, vitamins, vitamin, pill, pills'),
      option('🌙', 'Moon', 'bedtime, sleep, night, nap, go to bed'),
      option('⏰', 'Alarm clock', 'wake up, get up, alarm'),
    ],
  },
  {
    title: 'Food and kitchen',
    options: [
      option('🥣', 'Breakfast bowl', 'breakfast, cereal'),
      option('🥪', 'Sandwich', 'lunch, sandwich, lunchbox, lunch box, snack'),
      option('🍽️', 'Plate', 'table, dishes, dish, plates, dishwasher, dinner'),
      option('🧽', 'Sponge', 'wipe, sponge, scrub, counter, counters, sink, wash up, washing up'),
      option('🍳', 'Cooking', 'cook, cooking, bake, baking'),
      option('💧', 'Water', 'water, drink, water bottle'),
      option('🍎', 'Apple', 'fruit, apple, vegetables'),
    ],
  },
  {
    title: 'Around the house',
    options: [
      option('🧸', 'Toys', 'toys, toy, playroom, tidy, tidy up, clean up, clean room, clean your room'),
      option('🧹', 'Broom', 'sweep, vacuum, broom, floor, floors, mop, dust'),
      option('🧺', 'Laundry basket', 'laundry, washing, fold, hamper'),
      option('🧦', 'Socks', 'socks, sock'),
      option('🗑️', 'Trash bin', 'trash, garbage, bin, bins, rubbish'),
      option('♻️', 'Recycling', 'recycling, recycle'),
      option('🪴', 'Plant', 'plants, plant, flowers, garden, weeds, water the plants, water plants'),
      option('🍂', 'Leaves', 'leaves, rake, yard'),
      option('🚗', 'Car', 'car, drive'),
      option('🛒', 'Shopping cart', 'groceries, shopping, shop, store'),
      option('📬', 'Mailbox', 'mail, post, letters'),
    ],
  },
  {
    title: 'Pets',
    options: [
      option('🐶', 'Dog', 'dog, dogs, puppy'),
      option('🦮', 'Walking the dog', 'walk the dog, walk dog, dog walk'),
      option('🐱', 'Cat', 'cat, cats, kitten, litter, litter box'),
      option('🐟', 'Fish', 'fish, fish tank, aquarium'),
      option('🐹', 'Hamster', 'hamster, guinea pig, gerbil'),
      option('🐰', 'Rabbit', 'rabbit, bunny'),
      option('🐔', 'Chicken', 'chicken, chickens, hens, eggs'),
    ],
  },
  {
    title: 'School and play',
    options: [
      option('🎒', 'Backpack', 'backpack, bag, school, school bag'),
      option('✏️', 'Pencil', 'homework, write, writing, spelling, math, maths'),
      option('📖', 'Book', 'read, reading, book, books, library, story'),
      option('🎹', 'Piano', 'piano, music, practice piano, instrument'),
      option('🎨', 'Paint', 'art, draw, drawing, paint, craft, crafts'),
      option('⚽', 'Ball', 'soccer, football, ball, sport, sports, exercise'),
      option('🚲', 'Bike', 'bike, bicycle'),
      option('🎮', 'Games', 'screen time, game, games, tablet, tv'),
    ],
  },
]

export const TASK_PICTURES: readonly PictureOption[] = TASK_PICTURE_GROUPS.flatMap((g) => g.options)

/** The offered picture with this emoji, or undefined. */
export function pictureOption(picture: string | null): PictureOption | undefined {
  return TASK_PICTURES.find((o) => o.picture === picture)
}

/** How VoiceOver names a picture: its name here, or the emoji itself, which VoiceOver can read. */
export function pictureName(picture: string): string {
  return pictureOption(picture)?.name ?? picture
}

/**
 * The picture that fits a title best, or null: the longest word or phrase of
 * any picture that the title holds, and of equally long ones the one that comes
 * first in the title ("Walk the dog" is the walk, "Feed the dog" the dog).
 * English words only.
 */
export function suggestPicture(title: string): PictureOption | null {
  const text = ` ${(title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `
  let best: { option: PictureOption; length: number; at: number } | null = null
  for (const o of TASK_PICTURES) {
    for (const word of o.words) {
      const at = text.indexOf(` ${word} `)
      if (at < 0) continue
      if (!best || word.length > best.length || (word.length === best.length && at < best.at)) best = { option: o, length: word.length, at }
    }
  }
  return best?.option ?? null
}
