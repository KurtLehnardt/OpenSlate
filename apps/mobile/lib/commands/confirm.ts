/**
 * The token of a confirmation (docs/specs/smart-home.md 5.2). It is made from the id of the command and from everything that
 * the yes is about, so it needs no memory: the second run works out the same event again and compares. A yes to one event
 * can therefore never add another one, also when the text, the time zone or the calendar has changed in between.
 *
 * It is a fingerprint, so that nothing that was said is in it. It is no secret: whoever can send a command may send a yes.
 */
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import type { CommandKind } from './types'

export const confirmationToken = (id: string, kind: CommandKind, about: unknown): string =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify([id.toLowerCase(), kind, about])))).slice(0, 32)
