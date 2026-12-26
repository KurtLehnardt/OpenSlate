/**
 * A full iCloud account says so in words, never as CloudKit's code (#461). The first
 * upload gets the code per record, which records it without a pause, so the screen
 * shows the last error under the upload line.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SyncView } from './runtime'
import { errorText, failureCode, pauseText, sharingErrorText, statusText, WAITING_FOR_CONNECTION } from './sharing-copy'
import { EMPTY_STATUS, pendingChangeCount, readStatus, readUploadMarker } from './state'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, seedHousehold } from './testing/device'
import { SharingError, SyncTransportError } from './types'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

describe('iCloud storage full during the first upload (#461)', () => {
  it('a record refused with quotaExceeded reads as full storage, not as the code', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    expect(await ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
    ck.inject({ method: 'modifyAtomic', code: 'quotaExceeded', record: /./ })
    expect(await ipad.engine.run()).toEqual({ kind: 'error', code: 'quotaExceeded' })

    const status = await readStatus(ipad.db)
    const upload = await readUploadMarker(ipad.db)
    const view = { enabled: true, running: false, status, upload, zone: null, pending: 0, heldBack: [] }
    // The screen: the status line, and under it the last error while the upload is not paused.
    const shown = [statusText(view, (t) => t), upload && status.lastError && !status.paused ? errorText(status.lastError) : ''].join('\n')
    expect(shown).not.toContain('quotaExceeded')
    expect(shown).toContain('iCloud storage is full')

    // Room again: the upload finishes and nothing of it stays.
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect((await readStatus(ipad.db)).lastError).toBeNull()
  })
})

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
const invited = view({ zone: { scope: 'shared', zoneName: 'household', ownerName: 'owner' } })
const full = { ...EMPTY_STATUS, paused: 'quota' as const, lastError: 'quotaExceeded' }
const helps = /free up space or get more iCloud storage, or turn off Include photos and videos, then Sync now\./i

describe('the words of a full iCloud account (#461)', () => {
  it('say what helps, paused or not', () => {
    for (const text of [pauseText('quota'), errorText('quotaExceeded'), statusText(view({ status: full }), String)]) {
      expect(text).toMatch(/^iCloud storage is full\./)
      expect(text).toMatch(helps)
    }
  })

  it('talk about the owner\u2019s storage on an invited device', () => {
    const paused = statusText({ ...invited, status: full }, String)
    const unpaused = statusText({ ...invited, status: { ...EMPTY_STATUS, lastError: 'quotaExceeded' } }, String)
    for (const text of [paused, unpaused, errorText('quotaExceeded', { invited: true })]) {
      expect(text).toMatch(/^The owner's iCloud storage is full\./)
      expect(text).toContain('turn off Include photos and videos on this device, then Sync now.')
    }
    expect(sharingErrorText('quotaExceeded', { invited: true })).toMatch(/^The owner's iCloud storage is full\./)
    expect(sharingErrorText('quotaExceeded')).toMatch(/^iCloud storage is full\. Free up space/)
  })

  it('name the size of the photos and videos here when it is known', () => {
    const sentence = 'The photos and videos on this device take 1.2 GB; those already shared stay in iCloud.'
    expect(statusText(view({ status: full }), String, { mediaSize: '1.2 GB' })).toContain(sentence)
    expect(errorText('quotaExceeded', { mediaSize: '1.2 GB' })).toContain(sentence)
    expect(pauseText('quota')).not.toContain('take')
  })
})

describe('advice that would not help is left out, and each sentence is true (#461)', () => {
  const only = 'iCloud storage is full. Free up space or get more iCloud storage, then Sync now.'
  const owners = "The owner's iCloud storage is full. The owner can free up space or get more iCloud storage, then Sync now."
  const changes = 'Changes from this device wait until there is room; changes from other devices still arrive.'
  const files = 'Photos, videos and pictures wait until there is room; changes from other devices still arrive.'
  const info = { mediaSize: '1.2 GB' }

  it('during a first upload and a Replace, which send rows only and pull nothing', () => {
    for (const mode of ['first', 'replace'] as const) {
      const upload = { mode, high: 1, table: null, afterId: null }
      expect(statusText(view({ upload, status: full }), String, info)).toBe(`${only} The upload goes on once there is room.`)
    }
    expect(errorText('quotaExceeded', { ...info, photosCanHelp: false })).toBe(`${only} Changes stay on this device.`)
  })

  it('while changes wait to be sent: more than files is refused', () => {
    expect(statusText(view({ status: full, pending: 2 }), String, info)).toBe(`${only} ${changes}`)
    expect(statusText({ ...invited, pending: 1, status: full }, String, info)).toBe(`${owners} ${changes}`)
  })

  it('when Include photos and videos is off on this device already', () => {
    const off = { ...info, photosCanHelp: false }
    expect(statusText(view({ status: full }), String, off)).toBe(`${only} ${files}`)
    expect(statusText(view({ status: { ...EMPTY_STATUS, lastError: 'quotaExceeded' } }), String, off)).toBe(`${only} Changes stay on this device.`)
    expect(statusText({ ...invited, status: full }, String, off)).toBe(`${owners} ${files}`)
  })

  it('what the engine leaves waiting: only files refused leaves no change to send, a refused row does', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const screen = async () =>
      statusText(view({ status: await readStatus(phone.db), pending: await pendingChangeCount(phone.db), zone: { scope: 'shared', zoneName: 'household', ownerName: 'owner' } }), String)

    await phone.addPhoto('x1')
    ck.inject({ method: 'saveFile', code: 'quotaExceeded', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect(await screen()).toContain('turn off Include photos and videos on this device')
    expect(await screen()).toContain(files)

    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    ck.inject({ method: 'modifyAtomic', code: 'quotaExceeded', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect(await screen()).toBe(`${owners} ${changes}`)
  })
})

describe('a run under way does not say full (#461)', () => {
  const upload = { mode: 'first' as const, high: 1, table: null, afterId: null }

  it('shows the upload\u2019s progress, or that it syncs', () => {
    for (const status of [full, { ...EMPTY_STATUS, lastError: 'quotaExceeded' }]) {
      expect(statusText(view({ running: true, status }), String)).toBe('Syncing...')
      expect(statusText(view({ running: true, upload, status }), String)).toMatch(/^Uploading the household to iCloud \(part 1 of/)
    }
  })

  it('but keeps every other pause', () => {
    const status = { ...EMPTY_STATUS, paused: 'newer_shape' as const, lastError: 'quotaExceeded' }
    expect(statusText(view({ running: true, status }), String)).toBe(pauseText('newer_shape'))
  })
})

describe('a permission refused to the owner (#461)', () => {
  it('during an upload keeps the code, instead of asking the owner; an invited device still asks', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    await ipad.engine.turnOn()
    ck.inject({ method: 'modifyAtomic', code: 'permissionFailure' })
    expect(await ipad.engine.run()).toEqual({ kind: 'paused', reason: 'permission' })
    const status = await readStatus(ipad.db)
    const upload = await readUploadMarker(ipad.db)
    expect(statusText(view({ status, upload }), String)).toBe('Sync could not finish (permissionFailure) and tries again later. Changes stay on this device.')
    expect(statusText({ ...invited, status }, String)).toBe(pauseText('permission'))
  })
})

describe('the other codes a person can act on (#461)', () => {
  it('have words of their own, also under CloudKit\u2019s names, which a failed record carries', () => {
    for (const code of ['networkFailure', 'serverResponseLost']) {
      expect(errorText(code)).toBe(WAITING_FOR_CONNECTION)
      expect(sharingErrorText(code)).toBe(sharingErrorText('networkUnavailable'))
    }
    for (const code of ['notAuthenticated', 'accountChanged', 'accountTemporarilyUnavailable']) {
      expect(errorText(code)).not.toContain(code)
    }
    expect(sharingErrorText('accountTemporarilyUnavailable')).toBe('iCloud needs attention in the Settings app. Open it, then try again.')
    // A refused permission on the owner's own call keeps the code: there is no owner to ask, and no invitation.
    expect(errorText('permissionFailure')).toBe('Sync could not finish (permissionFailure) and tries again later. Changes stay on this device.')
    expect(sharingErrorText('permissionFailure')).toBe('iCloud could not do this (permissionFailure). Try again.')
    expect(sharingErrorText('permissionFailure', { invited: true })).toContain('This invitation was withdrawn')
    // An unknown code keeps its name, for a bug report.
    expect(errorText('serverRejectedRequest')).toContain('(serverRejectedRequest)')
  })

  it('are read from a failed transport call too, not only from a sharing call', () => {
    expect(failureCode(new SharingError('quotaExceeded'))).toBe('quotaExceeded')
    expect(failureCode(new SyncTransportError('networkUnavailable'))).toBe('networkUnavailable')
    expect(failureCode(new SyncTransportError('internalError'))).toBeNull()
    expect(failureCode(new Error('quotaExceeded'))).toBeNull()
  })
})
