/**
 * Editing a member's name, colour, picture (#257) and role (issue #168), as the web member
 * page does (updateMember in apps/web .../household/members/actions.ts).
 *
 * This is the mutation layer: the admin gate, the validation and the
 * last-admin rule all run here, when the write happens, not only in the UI.
 * A stale sheet, a second caller or a test cannot skip them.
 *
 * Rules, mirroring the web:
 * - Editing another member needs admin access: the PIN or the open unlock
 *   window (lib/pin-guard.ts). With no PIN set it needs an admin profile (the
 *   stored current member), as Remove does.
 * - Editing yourself (name, colour, picture) needs no admin access; changing a role
 *   always does. The web lets a member edit themselves but only admins set roles.
 * - A duplicate name is allowed: the web does not check it either.
 *
 * Added on the mobile side:
 * - The last active admin cannot be demoted or removed, by themselves or by anyone.
 * - Name: trimmed, 1 to MEMBER_NAME_MAX visible characters (graphemes), no
 *   control or invisible characters. The length is not checked again when
 *   the name is unchanged, so a long name stored earlier does not block a
 *   colour-only edit.
 * - Colour: one of MEMBER_COLORS (or the member's current colour, so a
 *   name-only edit still works for a colour that came from elsewhere).
 *
 * Pure of react-native, so it runs under plain node against a real database.
 */
import type { MemberRecord } from '../db/rows'
import type { Repos } from '../db/repos/types'
import { avatarValue } from '../member-avatar'
import { MEMBER_COLORS } from '../member-colors'
import { hasAdminAccessNow } from '../pin-guard'

export type MemberRole = MemberRecord['role']

export const MEMBER_ROLES: readonly MemberRole[] = ['admin', 'member', 'child']
export const MEMBER_NAME_MAX = 40

export type MemberEditErrorCode = 'denied' | 'invalid' | 'not_found' | 'last_admin'

/** A refused edit: nothing was changed. `message` is fit to show the user. */
export class MemberEditError extends Error {
  constructor(
    readonly code: MemberEditErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'MemberEditError'
  }
}

/**
 * Characters that draw nothing or reorder text: controls (\p{Cc}), format
 * characters such as zero-width, bidi and tag characters (\p{Cf}), line and
 * paragraph separators, private use, and the blank filler letters (Hangul
 * fillers, braille blank, combining grapheme joiner).
 * ZWJ and ZWNJ (also \p{Cf}) are real parts of emoji sequences and of Persian
 * and Indic names, so they are allowed, but only between two other characters
 * (never first, last or doubled).
 */
// eslint-disable-next-line no-misleading-character-class -- the combining and joiner code points are listed on purpose
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\u115F\u1160\u3164\uFFA0\u2800\u034F]/u
const JOINERS = '\u200C\u200D'
const FORMAT_OR_SPACE = /^[\p{Cf}\s]$/u
const NOT_VISIBLE = /^[\s\p{Z}\p{M}\u200C\u200D]*$/u
/** A cluster continues on these: marks, variation selectors, joiners, skin tones, tags. */
// eslint-disable-next-line no-misleading-character-class -- the joiner and skin-tone code points are listed on purpose
const EXTEND = /^[\p{M}\u200C\u200D\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]$/u
const REGIONAL = /^[\u{1F1E6}-\u{1F1FF}]$/u

type Segmenter = { segment(s: string): Iterable<unknown> }

/**
 * Number of user-perceived characters. Intl.Segmenter when the runtime has it
 * (V8 does; Hermes may not), otherwise an approximation: a combining mark,
 * variation selector, joiner or skin-tone modifier joins the previous
 * character, the character after a joiner joins it, and regional indicators
 * pair up into flags.
 */
export function graphemeCount(text: string): number {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter }).Segmenter
  if (typeof Seg === 'function') {
    try {
      let n = 0
      for (const _ of new Seg(undefined, { granularity: 'grapheme' }).segment(text)) n++
      return n
    } catch {
      // fall through to the approximation
    }
  }
  let n = 0
  let afterJoiner = false
  let regional = 0
  for (const ch of text) {
    const joins = afterJoiner || EXTEND.test(ch) || (REGIONAL.test(ch) && regional % 2 === 1)
    regional = REGIONAL.test(ch) ? regional + 1 : 0
    afterJoiner = ch === '\u200D'
    if (!joins) n++
  }
  return n
}

/** True when `name` has an invisible character; a joiner counts only when it is not between two ordinary characters. */
function hasInvisible(name: string): boolean {
  const chars = [...name]
  let kept = ''
  chars.forEach((ch, i) => {
    if (JOINERS.includes(ch)) {
      const prev = chars[i - 1]
      const next = chars[i + 1]
      const between = prev !== undefined && next !== undefined && !FORMAT_OR_SPACE.test(prev) && !FORMAT_OR_SPACE.test(next)
      if (between) return
    }
    kept += ch
  })
  return INVISIBLE.test(kept)
}

export type NameCheck = { ok: true; name: string } | { ok: false; message: string }

export interface NameOptions {
  /** The name is the member's stored one, unchanged: skip the length check. */
  skipLength?: boolean
}

export function validateMemberName(raw: string, options: NameOptions = {}): NameCheck {
  const name = raw.trim()
  if (!name || NOT_VISIBLE.test(name)) return { ok: false, message: 'Enter a name.' }
  if (hasInvisible(name)) {
    return { ok: false, message: 'The name cannot contain control or invisible characters.' }
  }
  if (!options.skipLength && graphemeCount(name) > MEMBER_NAME_MAX) {
    return { ok: false, message: `The name can be at most ${MEMBER_NAME_MAX} characters.` }
  }
  return { ok: true, name }
}

/**
 * TextInput maxLength counts UTF-16 units, not characters, so it cannot be
 * MEMBER_NAME_MAX without cutting a valid emoji name. This only stops a huge
 * paste; validateMemberName gives the real answer.
 */
export const MEMBER_NAME_INPUT_LIMIT = MEMBER_NAME_MAX * 8

/**
 * The stored form (palette spelling, upper case hex) of an allowed colour, or
 * null. Allowed: a MEMBER_COLORS entry, or the member's own current colour.
 */
export function resolveMemberColor(raw: string, currentColor: string | null): string | null {
  const wanted = raw.trim().toUpperCase()
  const fromPalette = MEMBER_COLORS.find((c) => c.toUpperCase() === wanted)
  if (fromPalette) return fromPalette
  if (currentColor && currentColor.trim().toUpperCase() === wanted) return currentColor
  return null
}

export const LAST_ADMIN_SELF_MESSAGE =
  'You are the only admin, so you cannot change your own role. Make someone else an admin first.'
export const LAST_ADMIN_OTHER_MESSAGE =
  'This is the only admin. Make someone else an admin first, so the household always has one.'

/**
 * Refusal message when giving `target` the role `newRole` would leave the
 * household without an active admin; null when it is fine. `members` are the
 * household's active members.
 */
export function lastAdminViolation(
  members: readonly Pick<MemberRecord, 'id' | 'role'>[],
  targetId: string,
  newRole: MemberRole,
  actorId: string | null | undefined,
): string | null {
  const target = members.find((m) => m.id === targetId)
  if (!target || target.role !== 'admin' || newRole === 'admin') return null
  const otherAdmins = members.some((m) => m.id !== targetId && m.role === 'admin')
  if (otherAdmins) return null
  return actorId === targetId ? LAST_ADMIN_SELF_MESSAGE : LAST_ADMIN_OTHER_MESSAGE
}

/**
 * What to change. A field that is left out keeps what is stored: a form sends
 * only what the person changed, so a value it was opened with does not undo a
 * newer one that arrived meanwhile (issue #497).
 */
export interface MemberEdit {
  id: string
  name?: string
  color?: string
  role?: MemberRole
  /**
   * The picture (#257): one emoji, or null for none. Left out, what is stored
   * stays, also a value this build does not know.
   */
  avatar?: string | null
}

export interface EditMemberDeps {
  /**
   * The device's STORED current member id (not the first-member fallback), or
   * null. Editing yourself skips the gate unless the role changes.
   */
  actorId: string | null | undefined
  /**
   * Whether admin access is open right now for `actor` (the actor's record, or
   * null). Defaults to hasAdminAccessNow: no prompt (it runs inside a form
   * sheet; the PIN was asked to open it), and with no PIN set the actor must
   * be an admin profile, as Remove requires.
   */
  hasAdminAccess?: (actor: MemberRecord | null) => Promise<boolean>
}

const defaultGate = (actor: MemberRecord | null) => hasAdminAccessNow({}, { destructive: { member: actor } })
export const MEMBER_EDIT_DENIED_MESSAGE =
  'Only an admin can do this, or the Security PIN unlock has expired. Nothing was changed.'
const GONE = 'That member is no longer in the household.'

async function activeActor(repos: Repos, actorId: string | null | undefined): Promise<MemberRecord | null> {
  if (!actorId) return null
  const actor = await repos.members.get(actorId)
  return actor && !actor.deleted_at ? actor : null
}

/**
 * Applies the edit, or throws MemberEditError and changes nothing. Checks, in
 * order: the member exists and is active; the gate; the fields; the
 * last-admin rule (re-read inside the transaction, so a concurrent change
 * cannot slip past). The write goes through repos.members.update, so the
 * members triggers log it in change_log and the db bus refreshes every screen.
 * Resolves the stored member; an edit that changes nothing writes nothing.
 */
export async function editMember(repos: Repos, input: MemberEdit, deps: EditMemberDeps): Promise<MemberRecord> {
  const target = await repos.members.get(input.id)
  if (!target || target.deleted_at) throw new MemberEditError('not_found', GONE)

  const isSelf = !!deps.actorId && deps.actorId === target.id
  const changesRole = input.role !== undefined && input.role !== target.role
  const gated = !isSelf || changesRole
  if (gated) {
    const actor = await activeActor(repos, deps.actorId)
    const allowed = await (deps.hasAdminAccess ?? defaultGate)(actor).catch(() => false)
    if (allowed !== true) throw new MemberEditError('denied', MEMBER_EDIT_DENIED_MESSAGE)
  }

  const name = input.name === undefined ? undefined : validateMemberName(input.name, { skipLength: input.name.trim() === target.name })
  if (name && !name.ok) throw new MemberEditError('invalid', name.message)
  const color = input.color === undefined ? undefined : resolveMemberColor(input.color, target.color)
  if (color === null) throw new MemberEditError('invalid', 'Pick one of the colours shown.')
  if (input.role !== undefined && !MEMBER_ROLES.includes(input.role)) throw new MemberEditError('invalid', 'Pick a role.')
  const avatarUrl = typeof input.avatar === 'string' ? avatarValue(input.avatar) : input.avatar
  if (typeof input.avatar === 'string' && avatarUrl === null) throw new MemberEditError('invalid', 'Pick one of the pictures shown.')

  return repos.tx(async (r) => {
    const fresh = await r.members.get(input.id)
    if (!fresh || fresh.deleted_at) throw new MemberEditError('not_found', GONE)
    // The role changed since the check above, so this is now a role change that no gate has seen.
    if (!gated && input.role !== undefined && input.role !== fresh.role) throw new MemberEditError('denied', MEMBER_EDIT_DENIED_MESSAGE)
    const active = await r.members.list(fresh.household_id)
    const refusal = lastAdminViolation(active, fresh.id, input.role ?? fresh.role, deps.actorId)
    if (refusal) throw new MemberEditError('last_admin', refusal)
    const patch: Partial<Pick<MemberRecord, 'name' | 'color' | 'role' | 'avatar_url'>> = {}
    if (name && name.name !== fresh.name) patch.name = name.name
    if (color !== undefined && color !== fresh.color) patch.color = color
    if (input.role !== undefined && input.role !== fresh.role) patch.role = input.role
    if (avatarUrl !== undefined && avatarUrl !== fresh.avatar_url) patch.avatar_url = avatarUrl
    if (Object.keys(patch).length === 0) return fresh
    const updated = await r.members.update(fresh.id, patch)
    if (!updated) throw new MemberEditError('not_found', GONE)
    return updated
  })
}

export const LAST_ADMIN_REMOVE_MESSAGE =
  'This is the only admin, so they cannot be removed. Make someone else an admin first.'

/**
 * Removes (soft-deletes) a member, refusing to remove the last active admin.
 * The admin gate for removing stays with the caller (requireAdminAccess with
 * the destructive option); this is the rule that no gate can waive. Resolves
 * false when the member was not active. Completed tasks and stars are kept.
 */
export async function removeMember(repos: Repos, memberId: string): Promise<boolean> {
  return repos.tx(async (r) => {
    const target = await r.members.get(memberId)
    if (!target || target.deleted_at) return false
    const active = await r.members.list(target.household_id)
    if (target.role === 'admin' && !active.some((m) => m.id !== target.id && m.role === 'admin')) {
      throw new MemberEditError('last_admin', LAST_ADMIN_REMOVE_MESSAGE)
    }
    return r.members.softDelete(memberId)
  })
}
