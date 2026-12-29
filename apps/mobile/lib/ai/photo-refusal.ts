/**
 * A service that refuses a request because of its photo. No service documents a code for it, so its words are compared,
 * and only to pick one of the fixed sentences: they are never shown. When nothing here fits, the caller's own rules do.
 */
import type { AiErrorCode } from './errors'

const STATUSES = [400, 404, 413, 415, 422, 500, 501]
const PHOTO = /image|\bvision\b|multi-?modal|modalit/i
const TOO_BIG = /\b(?:size|bytes|[km]i?b|pixels?|dimensions?|resolution|too (?:large|big))\b/i
const NOT_TAKEN =
  /\bnot (?:an? )?(?:support|multi|vision|allow|accept|permit|enabl|available|able)|n't support|unsupported|\bno endpoints\b|\bonly (?:support|accept|text)|(?:support|accept)s? only|\bcannot\b|\bcan't\b|\bmissing\b|\bat most 0\b/i
/** A model for text only can say no more than that: a photo makes the content a list, and it wants a text. */
const WANTS_TEXT = /\bcontent\b\W{0,3}(?:must|should) be a string/i
/** A number of photos that the model does take. It can stand in a sentence with "does not support", so it is looked for first. */
const TAKES_FEWER = /\btoo many (?:\w+ ){0,3}images?\b|\b(?:at most|max(?:imum)?|up to|more than|limit(?:ed)?|exceeds?)\b[^.\n\d]{0,30}\b[1-9]\d* images?\b/i
const TOO_MANY = /(?:too many|at most|maximum|up to|limit|exceed)[^.\n]{0,40}\bimages?\b|\bimages?\b[^.\n]{0,40}(?:per (?:request|prompt|message)|limit)/i

export function photoRefusal(status: number, text: string, model: string): AiErrorCode | null {
  if (!STATUSES.includes(status)) return null
  // The name of the model can have "vision" in it, also when the message is that there is no such model.
  const words = text.slice(0, 5000).split(model).join(' ')
  if (WANTS_TEXT.test(words)) return 'no_images'
  if (!PHOTO.test(words)) return status === 413 ? 'too_large' : null
  if (TAKES_FEWER.test(words)) return 'too_many_images'
  if (status === 413 || TOO_BIG.test(words)) return 'too_large'
  if (NOT_TAKEN.test(words)) return 'no_images'
  return TOO_MANY.test(words) ? 'too_many_images' : null
}
