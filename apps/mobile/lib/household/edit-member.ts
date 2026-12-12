/**
 * Editing a member's name, colour and role (issue #168), as the web member
 * page does (updateMember in apps/web .../household/members/actions.ts).
 *
 * This is the mutation layer: the admin gate, the validation and the
 * last-admin rule all run here, when the write happens, not only in the UI.
 * A stale sheet, a second caller or a test cannot skip them.
 *
 * Rules, mirroring the web:
 * - Editing another member needs admin access (the PIN or the open unlock
 *   window, lib/pin-guard.ts; with no PIN set it is open, like Add member).
 * - Editing yourself (name, colour) needs no admin access; changing a role
 *   always does. The web lets a member edit themselves but only admins set roles.
 * - A duplicate name is allowed: the web does not check it either.
 *
 * Added on the mobile side:
 * - The last active admin cannot be demoted, by themselves or by anyone.
 * - Name: trimmed, 1 to MEMBER_NAME_MAX characters, no control characters.
 * - Colour: one of MEMBER_COLORS (or the member's current colour, so a
 *   name-only edit still works for a colour that came from elsewhere).
 *
 * Pure of react-native, so it runs under plain node against a real database.
 */
import type { MemberRecord } from '../db/rows'
import type { Repos } from '../db/repos/types'
import { MEMBER_COLORS } from '../member-colors'
import { ADMIN_ACCESS_EXPIRED_MESSAGE, hasAdminAccessNow } from '../pin-guard'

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

// C0 and C1 controls, DEL, and the line and paragraph separators.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/

export type NameCheck = { ok: true; name: string } | { ok: false; message: string }

export function validateMemberName(raw: string): NameCheck {
  const name = raw.trim()
  if (!name) return { ok: false, message: 'Enter a name.' }
  if (CONTROL_CHARS.test(name)) return { ok: false, message: 'The name cannot contain control characters.' }
  if ([...name].length > MEMBER_NAME_MAX) {
    return { ok: false, message: `The name can be at most ${MEMBER_NAME_MAX} characters.` }
  }
  return { ok: true, name }
}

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

export interface MemberEdit {
  id: string
  name: string
  color: string
  role: MemberRole
}

export interface EditMemberDeps {
  /** The device's current member id: editing yourself skips the gate (unless the role changes). */
  actorId: string | null | undefined
  /**
   * Whether admin access is open right now. Defaults to hasAdminAccessNow
   * (no prompt: it runs inside a form sheet; the PIN was asked to open it).
   */
  hasAdminAccess?: () => Promise<boolean>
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
  if (!target || target.deleted_at) throw new MemberEditError('not_found', 'That member is no longer in the household.')

  const isSelf = !!deps.actorId && deps.actorId === target.id
  const changesRole = input.role !== target.role
  if (!isSelf || changesRole) {
    const allowed = await (deps.hasAdminAccess ?? hasAdminAccessNow)().catch(() => false)
    if (allowed !== true) throw new MemberEditError('denied', ADMIN_ACCESS_EXPIRED_MESSAGE)
  }

  const name = validateMemberName(input.name)
  if (!name.ok) throw new MemberEditError('invalid', name.message)
  const color = resolveMemberColor(input.color, target.color)
  if (!color) throw new MemberEditError('invalid', 'Pick one of the colours shown.')
  if (!MEMBER_ROLES.includes(input.role)) throw new MemberEditError('invalid', 'Pick a role.')

  return repos.tx(async (r) => {
    const fresh = await r.members.get(input.id)
    if (!fresh || fresh.deleted_at) throw new MemberEditError('not_found', 'That member is no longer in the household.')
    const active = await r.members.list(fresh.household_id)
    const refusal = lastAdminViolation(active, fresh.id, input.role, deps.actorId)
    if (refusal) throw new MemberEditError('last_admin', refusal)
    const patch: Partial<Pick<MemberRecord, 'name' | 'color' | 'role'>> = {}
    if (name.name !== fresh.name) patch.name = name.name
    if (color !== fresh.color) patch.color = color
    if (input.role !== fresh.role) patch.role = input.role
    if (Object.keys(patch).length === 0) return fresh
    const updated = await r.members.update(fresh.id, patch)
    if (!updated) throw new MemberEditError('not_found', 'That member is no longer in the household.')
    return updated
  })
}
