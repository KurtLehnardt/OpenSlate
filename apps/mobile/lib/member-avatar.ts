/**
 * A member's picture (#257): members.avatar_url holds 'emoji:<one emoji>'. The
 * prefix leaves the column free for another kind later; anything this build
 * does not know gives no picture, and is never shown as text or opened as an
 * address. Pure, with no react-native import.
 */
import { clusters } from './graphemes'
import { taskPicture } from './task-picture'

const EMOJI_PREFIX = 'emoji:'

/**
 * The longest stored value read, in UTF-16 units: the prefix and the longest
 * emoji lib/task-picture.ts takes (32 code points). Longer is not looked into.
 */
const MAX_STORED_LENGTH = EMOJI_PREFIX.length + 64

export type MemberAvatarValue = { kind: 'emoji'; value: string } | { kind: 'none' }

const NONE: MemberAvatarValue = { kind: 'none' }

/** What members.avatar_url, as stored, says to draw. */
export function parseAvatar(stored: unknown): MemberAvatarValue {
  if (typeof stored !== 'string' || stored.length > MAX_STORED_LENGTH || !stored.startsWith(EMOJI_PREFIX)) return NONE
  // Exactly one emoji, whole: a skin tone or a joined emoji is one, text and two emoji are none.
  const emoji = taskPicture(stored.slice(EMOJI_PREFIX.length))
  return emoji ? { kind: 'emoji', value: emoji } : NONE
}

/** The member's emoji, or null. */
export function avatarEmoji(stored: unknown): string | null {
  const parsed = parseAvatar(stored)
  return parsed.kind === 'emoji' ? parsed.value : null
}

/** What to store for `emoji`, or null when it is not exactly one emoji. */
export function avatarValue(emoji: string): string | null {
  const value = avatarEmoji(EMOJI_PREFIX + emoji)
  return value ? EMOJI_PREFIX + value : null
}

/** The letter in the circle of a member with no picture. */
export function memberInitial(name: string): string {
  // A whole character: half of an emoji is not text, and a file with one in it cannot be read (lib/widgets).
  return (clusters(name.trim())[0] ?? '?').toUpperCase()
}

export interface AvatarChoice {
  emoji: string
  /** Spoken by VoiceOver. */
  name: string
}

const choice = (emoji: string, name: string): AvatarChoice => ({ emoji, name })

/** The pictures the picker offers. All are single code points of Emoji 12 or older, so iPadOS 17 draws them. */
export const AVATAR_CHOICES: readonly AvatarChoice[] = [
  choice('🐶', 'Dog'),
  choice('🐱', 'Cat'),
  choice('🐭', 'Mouse'),
  choice('🐹', 'Hamster'),
  choice('🐰', 'Rabbit'),
  choice('🦊', 'Fox'),
  choice('🐻', 'Bear'),
  choice('🐼', 'Panda'),
  choice('🐨', 'Koala'),
  choice('🐯', 'Tiger'),
  choice('🦁', 'Lion'),
  choice('🐮', 'Cow'),
  choice('🐷', 'Pig'),
  choice('🐸', 'Frog'),
  choice('🐵', 'Monkey'),
  choice('🐧', 'Penguin'),
  choice('🐥', 'Chick'),
  choice('🦆', 'Duck'),
  choice('🦉', 'Owl'),
  choice('🦄', 'Unicorn'),
  choice('🐝', 'Bee'),
  choice('🦋', 'Butterfly'),
  choice('🐢', 'Turtle'),
  choice('🐙', 'Octopus'),
  choice('🐬', 'Dolphin'),
  choice('🐳', 'Whale'),
  choice('🦖', 'Dinosaur'),
  choice('🦒', 'Giraffe'),
  choice('🐘', 'Elephant'),
  choice('🦥', 'Sloth'),
  choice('🦔', 'Hedgehog'),
  choice('🐞', 'Ladybug'),
  choice('😀', 'Grinning face'),
  choice('😊', 'Smiling face'),
  choice('😎', 'Face with sunglasses'),
  choice('🤓', 'Face with glasses'),
  choice('🥳', 'Party face'),
  choice('🤠', 'Cowboy face'),
  choice('🤖', 'Robot'),
  choice('👻', 'Ghost'),
]

/** How VoiceOver names a picture: its name here, or the emoji itself, which VoiceOver can read. */
export function avatarName(emoji: string): string {
  return AVATAR_CHOICES.find((c) => c.emoji === emoji)?.name ?? emoji
}
