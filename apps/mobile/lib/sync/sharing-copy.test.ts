import { describe, expect, it } from 'vitest'
import { SYNC_TABLES } from './codec'
import type { SyncView } from './runtime'
import {
  countLines,
  errorText,
  heldBackLabel,
  joinMessage,
  joinQuestion,
  moreHeldBack,
  noticeText,
  pauseText,
  statusText,
  turnOffQuestion,
  turnOnMessage,
  uploadText,
  WAITING_FOR_CONNECTION,
} from './sharing-copy'
import { EMPTY_STATUS, type OffNotice, type PauseReason } from './state'

const view = (over: Partial<SyncView> = {}): SyncView => ({
  enabled: true,
  running: false,
  status: { ...EMPTY_STATUS },
  upload: null,
  zone: { scope: 'private', zoneName: 'household', ownerName: 'owner' },
  pending: 0,
  heldBack: [],
  ...over,
})
const at = (iso: string) => `at ${iso}`

describe('the words of Household sharing (lib/sync/sharing-copy.ts)', () => {
  it('reads responseLost exactly as networkUnavailable: waiting for a connection, not an error of its own (#279 R2-4)', () => {
    expect(errorText('responseLost')).toBe(WAITING_FOR_CONNECTION)
    expect(errorText('networkUnavailable')).toBe(WAITING_FOR_CONNECTION)
    const lost = statusText(view({ status: { ...EMPTY_STATUS, lastError: 'responseLost', lastSuccessAt: '2026-12-22T10:00:00.000Z' } }), at)
    const offline = statusText(view({ status: { ...EMPTY_STATUS, lastError: 'networkUnavailable', lastSuccessAt: '2026-12-22T10:00:00.000Z' } }), at)
    expect(lost).toBe(offline)
    expect(errorText('zoneBusy')).not.toBe(WAITING_FOR_CONNECTION)
  })

  it('has words for every notice and pause, and a pause wins over everything else', () => {
    const notices: OffNotice[] = ['zone_gone', 'upload_taken_over', 'device_copied']
    for (const n of notices) expect(noticeText(n).length).toBeGreaterThan(20)
    expect(noticeText('device_copied')).toMatch(/copy of another one.*turn sync on again to use the household in iCloud/)
    const pauses: PauseReason[] = ['newer_shape', 'account_changed', 'quota', 'household_mismatch', 'needs_verification', 'permission', 'deletion_refused']
    for (const p of pauses) expect(pauseText(p).length).toBeGreaterThan(20)
    expect(pauseText('newer_shape')).toMatch(/^Update OpenSlate on this device/)
    expect(pauseText('deletion_refused', 'lists:l1')).toContain('(lists:l1)')
    const paused = view({ upload: { mode: 'first', high: 1, table: 'members', afterId: 'm1' }, status: { ...EMPTY_STATUS, paused: 'quota', lastError: 'quotaExceeded' } })
    // An upload sends rows only, so photos are not suggested (#461).
    expect(statusText(paused, at)).toBe(pauseText('quota', null, { photosCanHelp: false, waiting: 'upload' }))
  })

  it('says off, syncing, uploading and when it last synced', () => {
    expect(statusText(view({ enabled: false }), at)).toBe('Off on this device.')
    expect(statusText(view(), at)).toBe('On. Not synced yet.')
    expect(statusText(view({ running: true }), at)).toBe('Syncing...')
    expect(statusText(view({ status: { ...EMPTY_STATUS, lastSuccessAt: 'T' } }), at)).toBe('On. Last synced at T.')
    expect(uploadText({ mode: 'first', high: 1, table: null, afterId: null })).toContain(`(part 1 of ${SYNC_TABLES.length})`)
    expect(uploadText({ mode: 'replace', high: 1, table: SYNC_TABLES[2], afterId: 'x' })).toMatch(/^Replacing the household in iCloud with this device's data \(part 3 of/)
    // Also after "Use the household in iCloud" on a stopped upload, which sends none of this device's data (#432).
    expect(uploadText({ mode: 'replace', how: 'merge', high: 1, table: null, afterId: null })).toMatch(/^Finishing the upload of the household to iCloud \(part 1 of/)
  })

  it('counts what cannot be shared, what waits for it and what cannot be shown here', () => {
    expect(countLines({ ...EMPTY_STATUS })).toEqual([])
    expect(countLines({ ...EMPTY_STATUS, heldBack: 1, savesWaiting: 3, deletionsWaiting: 1, quarantined: 2 })).toEqual([
      '1 change on this device cannot be shared. It is tried again after the next edit or an app update.',
      '4 more changes wait for it.',
      '2 changes from other devices cannot be shown on this device yet. Updating OpenSlate may fix this.',
    ])
  })

  it('counts what waits for a Replace in a sentence of its own, and "them" never stands alone (#413)', () => {
    const line = (n: number) => countLines({ ...EMPTY_STATUS, replaceWaiting: n })
    expect(line(1)).toEqual(['1 change on this device waits until another device has finished replacing the household in iCloud. If it does not finish, it is sent without waiting any longer after a while.'])
    expect(line(5)).toEqual(['5 changes on this device wait until another device has finished replacing the household in iCloud. If it does not finish, they are sent without waiting any longer after a while.'])
    expect(countLines({ ...EMPTY_STATUS, heldBack: 2, savesWaiting: 1, replaceWaiting: 3 })).toEqual([
      '2 changes on this device cannot be shared. They are tried again after the next edit or an app update.',
      '1 more change waits for them.',
      '3 changes on this device wait until another device has finished replacing the household in iCloud. If it does not finish, they are sent without waiting any longer after a while.',
    ])
    // What they waited for was sent since the last count.
    expect(countLines({ ...EMPTY_STATUS, savesWaiting: 4, deletionsWaiting: 1 })).toEqual(['5 changes on this device wait to be sent.'])
    expect(countLines({ ...EMPTY_STATUS, savesWaiting: 1 })).toEqual(['1 change on this device waits to be sent.'])
  })

  it('names a change that cannot be shared: an event by its title and when, any other row by its kind only (#342)', () => {
    const when = (start: string, allDay: boolean) => `${allDay ? 'day' : 'at'} ${start}`
    const ev = (title: string, allDay = false, recurring = false) => ({ table: 'events', id: 'e', exists: true, event: { title, start: '2026-12-16T17:00:00', allDay, recurring } })
    expect(heldBackLabel(ev('Dentist'), when)).toBe('"Dentist", at 2026-12-16T17:00:00')
    expect(heldBackLabel(ev('Soccer', false, true), when)).toBe('"Soccer", repeating from at 2026-12-16T17:00:00')
    expect(heldBackLabel(ev('Fair', true), when)).toBe('"Fair", day 2026-12-16T17:00:00')
    expect(heldBackLabel(ev('  '), when)).toBe('An event without a title, at 2026-12-16T17:00:00')
    expect(heldBackLabel({ table: 'events', id: 'gone', exists: false }, when)).toBe('An event')
    // Never a name, an email address or a phone number: only the kind of row.
    expect(heldBackLabel({ table: 'members', id: 'm1', exists: true }, when)).toBe('A family member')
    expect(heldBackLabel({ table: 'ics_subscriptions', id: 's1', exists: true }, when)).toBe('A calendar subscription')
    expect(heldBackLabel({ table: 'not_a_table_yet', id: 'x', exists: true }, when)).toBe('A change on this device')
    for (const t of SYNC_TABLES) expect(heldBackLabel({ table: t, id: 'x', exists: true }, when), t).not.toBe('A change on this device')
    expect(moreHeldBack(0)).toBeNull()
    expect(moreHeldBack(1)).toBe('And 1 other change that cannot be shared.')
    expect(moreHeldBack(4)).toBe('And 4 other changes that cannot be shared.')
  })

  it('warns before Turn off with the unsent changes, the unfinished upload and what waits (11.1)', () => {
    const plain = turnOffQuestion({ pending: 0, uploading: false, status: { ...EMPTY_STATUS } })
    expect(plain.message).toBe('Sync stops on this device. Everything on it stays, and other devices keep syncing with each other.')
    const full = turnOffQuestion({ pending: 12, uploading: 'first', status: { ...EMPTY_STATUS, heldBack: 1, savesWaiting: 2 } })
    expect(full.message).toContain('This device is still uploading the household.')
    expect(full.message).toContain('12 changes on this device have not been sent.')
    expect(full.message).toContain('3 changes that iCloud refuses or that wait')
    const replace = (n: number) => turnOffQuestion({ pending: 12, uploading: false, status: { ...EMPTY_STATUS, replaceWaiting: n } }).message
    expect(replace(4)).toContain('4 changes wait for another device to finish replacing the household in iCloud.')
    expect(replace(1)).toContain('1 change waits for another device to finish replacing the household in iCloud.')
    expect(replace(4)).not.toContain('That includes')
  })

  it('says before a join that what Siri was told and what waits goes too, and nothing when nothing waits', () => {
    const impact = { pending: 0, sameHousehold: false, albums: 0, photos: 0 }
    expect(joinQuestion({ ...impact, waiting: [] })).toEqual(joinQuestion(impact))
    expect(joinQuestion({ ...impact, waiting: ['a', 'b'] }).message).toBe(
      `${joinQuestion(impact).message} 2 things you told Siri have not been added yet. They are deleted too.`
    )
  })

  it('says after a join that something from Siri could not be deleted', () => {
    expect(joinMessage({ kind: 'joined', quarantined: 0 })).toBeNull()
    expect(joinMessage({ kind: 'joined', quarantined: 0, commandsLeft: true })).toEqual({
      title: 'Household joined',
      message: 'Something you told Siri before could not be deleted, so it may still be added.',
    })
    expect(joinMessage({ kind: 'joined', quarantined: 1, commandsLeft: true })?.message).toMatch(/^1 change from iCloud .* may fix this\. Something you told Siri/)
  })

  it('asks before Use the household in iCloud, with the changes that will be lost (11.2)', () => {
    const same = { pending: 0, sameHousehold: true, albums: 2, photos: 40 }
    expect(joinQuestion(same).message).not.toMatch(/will be lost/)
    // Phase 5: albums and photos are in the household, so they come back from iCloud.
    expect(joinQuestion(same).message).toContain('It is the same household, so its albums and photos in iCloud come back with it.')
    // Albums and photos not in iCloud yet are removed by the join, even of the same household (#345 M3).
    const unsent = joinQuestion({ ...same, unsentAlbums: 1, unsentPhotos: 3 })
    expect(unsent.message).toContain("this device's 1 photo album and 3 photos and videos that are not in iCloud yet are removed.")
    expect(unsent.message).toContain('back up first with Include photos turned on')
    expect(unsent.backUp).toBe('Back up first, with photos')
    expect(joinQuestion({ ...same, unsentPhotos: 1 }).message).toContain("this device's 1 photo or video that is not in iCloud yet is removed.")
    expect(joinQuestion({ ...same, pending: 1 }).message).toContain('1 change on this device has not reached iCloud and will be lost. Back up first to keep a copy.')
    expect(joinQuestion({ ...same, pending: 5 }).message).toContain('The PIN stays.')
  })

  it('another household: says plainly that this device\'s household, albums and photos are removed, with the counts, and offers a backup with photos (7.4 step 2)', () => {
    const q = joinQuestion({ pending: 3, sameHousehold: false, albums: 2, photos: 41 })
    expect(q.title).toBe('Use a different household?')
    expect(q.message).toContain('The household in iCloud is not the one on this device.')
    expect(q.message).toContain("This device's own household is removed, with its 2 photo albums and 41 photos and videos.")
    expect(q.message).toContain('back up first with Include photos turned on')
    expect(q.message).toContain('3 changes on this device have not reached iCloud and will be lost.')
    expect(q.backUp).toBe('Back up first, with photos')
    const none = joinQuestion({ pending: 0, sameHousehold: false, albums: 0, photos: 0 })
    // Only what the household in iCloud holds names photos: nothing about this device's own.
    expect(none.message).not.toMatch(/with its|0 photo|Include photos/)
    expect(none.backUp).toBe('Back up first')
    expect(joinQuestion({ pending: 0, sameHousehold: false, albums: 1, photos: 1 }).message).toContain('1 photo album and 1 photo or video')
  })

  it('explains each turn-on and join outcome that needs words, and none that the screen shows by itself', () => {
    expect(turnOnMessage({ kind: 'uploading', mode: 'first' })).toBeNull()
    expect(turnOnMessage({ kind: 'choose', zone: { zoneName: 'household', ownerName: 'o' }, householdId: 'h1' })).toBeNull()
    expect(turnOnMessage({ kind: 'no_account', status: 'noAccount' })?.message).toMatch(/not signed in to iCloud/)
    expect(turnOnMessage({ kind: 'busy' })?.message).toContain('If it does not finish, try again after ten minutes or more')
    expect(turnOnMessage({ kind: 'marker_failed' })?.message).toMatch(/Unlock the device and try again/)
    expect(joinMessage({ kind: 'joined', quarantined: 0 })).toBeNull()
    expect(joinMessage({ kind: 'household_invalid', detail: 'unknown time zone' })?.message).toContain('Nothing on this device was changed.')
  })
})

describe('sharing across Apple IDs (phase 4)', async () => {
  const copy = await import('./sharing-copy')
  const inv = { id: 'i', title: ' The Doe Home ', ownerName: '', url: 'u', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false }

  it('the join question names the household and the owner as iCloud names them, and what it replaces', () => {
    const fresh = copy.invitationQuestion(inv, { pending: 0, sameHousehold: false, albums: 0, photos: 0, hasHousehold: false })
    expect(fresh.title).toBe('Join The Doe Home?')
    // No owner name from iCloud: the question says so instead of inventing one (#335 N10).
    expect(fresh.message).toContain("iCloud did not give the owner's name")
    expect(fresh.message).toContain('Join only if you expected an invitation to this household.')
    expect(fresh.message).toContain('come to this device')
    expect(fresh.backUp).toBeNull()
    const withData = copy.invitationQuestion({ ...inv, ownerName: 'Alex Doe' }, { pending: 1, sameHousehold: false, albums: 0, photos: 0, hasHousehold: true })
    expect(withData.message).toContain('Shared by Alex Doe')
    expect(withData.message).toContain('replace what is on this device')
    expect(withData.message).toContain('1 change on this device has not reached iCloud and will be lost')
    expect(withData.backUp).toBe('Back up first')
  })

  it('without a Back up first button (the wizard), no question sends the person to it; what is lost is still said (#479)', () => {
    const base = { pending: 2, sameHousehold: false, albums: 1, photos: 2, hasHousehold: true }
    const impacts = [base, { ...base, albums: 0, photos: 0 }, { ...base, sameHousehold: true }, { ...base, sameHousehold: true, unsentPhotos: 2 }, { ...base, stopped: true }]
    for (const impact of impacts) {
      for (const q of [joinQuestion, (i: typeof base, o?: { canBackUp?: boolean }) => copy.invitationQuestion(inv, i, o)]) {
        const { message } = q(impact, { canBackUp: false })
        expect(message).not.toMatch(/back up first/i)
        expect(message).toContain('2 changes on this device have not reached iCloud and will be lost.')
      }
      expect(joinQuestion(impact).message).toMatch(/back up first/i)
    }
  })

  it('people lines, removal and errors read plainly', () => {
    expect(copy.participantLine({ id: 'a', name: '', owner: false, status: 'invited', me: false })).toEqual({ name: 'Someone you invited', status: 'Invited, not joined yet' })
    expect(copy.participantLine({ id: 'b', name: 'Alex', owner: true, status: 'joined', me: true }).status).toBe('Owner (this Apple Account)')
    expect(copy.removeQuestion('').title).toBe('Remove this person?')
    expect(copy.sharingErrorText('networkUnavailable')).toBe(copy.sharingErrorText('responseLost'))
    expect(copy.sharingErrorText('unknownItem')).toContain('not for the Apple Account')
    expect(copy.sharingErrorText('zoneBusy')).toBe('iCloud is busy. Try again in a moment.')
    expect(copy.ownerMessage({ kind: 'not_ready' }).title).toBe('Not ready yet')
    expect(copy.invitationMessage({ kind: 'already_joined' })?.title).toBe('Already in this household')
    expect(copy.invitationMessage({ kind: 'sync_on' })?.title).toBe('Turn off Household sharing on this device first')
    expect(copy.sharingErrorText('participantNotFound')).toContain('no longer in the household')
    expect(copy.invitationMessage({ kind: 'joined', quarantined: 0 })).toBeNull()
  })

  it('the explanation no longer says the household stays on one Apple Account', () => {
    expect(copy.SHARING_EXPLANATION.join(' ')).toContain('the people you invite')
    expect(copy.SHARING_EXPLANATION.join(' ')).not.toContain('For now it is shared only')
  })
})

describe('review follow-ups (#331, #338)', async () => {
  const copy = await import('./sharing-copy')
  const inv = { id: 'i', title: 'Home', ownerName: 'Alex', url: 'u', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false }

  it('never says "0 photo albums" or "0 photos": only what the device has is named', () => {
    const photosOnly = joinQuestion({ pending: 0, sameHousehold: false, albums: 0, photos: 3 }).message
    expect(photosOnly).toContain("This device's own household is removed, with its 3 photos and videos.")
    expect(photosOnly).not.toMatch(/\b0 photo/)
    const albumsOnly = joinQuestion({ pending: 0, sameHousehold: false, albums: 1, photos: 0 }).message
    expect(albumsOnly).toContain('with its 1 photo album.')
    expect(albumsOnly).not.toMatch(/\b0 photo/)
    const invited = copy.invitationQuestion(inv, { pending: 0, sameHousehold: false, albums: 0, photos: 1, hasHousehold: true }).message
    expect(invited).toContain("This device's own household goes, with its 1 photo or video.")
    expect(invited).not.toMatch(/\b0 photo/)
  })

  it('the busy message names a join among the app locks, wherever it is shown', () => {
    const busy = 'A backup, restore, erase, household join or photo import is running. Try again when it has finished.'
    expect(turnOnMessage({ kind: 'app_busy' })?.message).toBe(busy)
    expect(joinMessage({ kind: 'app_busy' })?.message).toBe(busy)
    expect(joinMessage({ kind: 'busy' })?.message).toBe(busy)
    expect(copy.invitationMessage({ kind: 'app_busy' })?.message).toBe(busy)
  })

  it('a join refused because another household is in iCloud by now, and a Delete that found no household, say what happened', () => {
    const changed = joinMessage({ kind: 'changed' })
    expect(changed?.title).toBe('The household in iCloud changed')
    expect(changed?.message).toContain('nothing on this device was changed')
    expect(copy.STALLED_GONE.message).toContain('no longer in iCloud')
    expect(copy.STALLED_GONE.message).toContain('Nothing was deleted.')
    expect(copy.STALLED_GONE.message).not.toContain('went on with its upload')
  })

  it('the re-accept that could not check says so and that nothing was accepted (#338)', () => {
    expect(copy.REJOIN_WAIT).toContain('could not check with iCloud')
    expect(copy.REJOIN_WAIT).toContain('nothing was accepted')
    // Not only CloudKit's wait (a failed run too), and the wait can be up to an hour: no promise of minutes.
    expect(copy.REJOIN_WAIT).not.toMatch(/asked OpenSlate to wait|minute/)
  })
})
