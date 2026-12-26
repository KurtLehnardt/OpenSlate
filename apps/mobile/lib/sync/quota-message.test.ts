/**
 * A full iCloud account says so in words, never as CloudKit's code (#461). The first
 * upload gets the code per record, which records it without a pause, so the screen
 * shows the last error under the upload line.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SyncView } from './runtime'
import { errorText, failureCode, pauseText, sharingErrorText, statusText, WAITING_FOR_CONNECTION } from './sharing-copy'
import { EMPTY_STATUS, readStatus, readUploadMarker } from './state'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, seedHousehold } from './testing/device'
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
    const sentence = 'The photos and videos on this device take 1.2 GB.'
    expect(statusText(view({ status: full }), String, { mediaSize: '1.2 GB' })).toContain(sentence)
    expect(errorText('quotaExceeded', { mediaSize: '1.2 GB' })).toContain(sentence)
    expect(pauseText('quota')).not.toContain('take')
  })
})

describe('advice that would not help is left out (#461)', () => {
  const only = 'iCloud storage is full. Free up space or get more iCloud storage, then Sync now.'
  const owners = "The owner's iCloud storage is full. The owner can free up space or get more iCloud storage, then Sync now."
  const info = { mediaSize: '1.2 GB' }

  it('during a first upload and a Replace, which send rows only', () => {
    for (const mode of ['first', 'replace'] as const) {
      const upload = { mode, high: 1, table: null, afterId: null }
      expect(statusText(view({ upload, status: full }), String, info)).toBe(`${only} Changes from this device wait until there is room; changes from other devices still arrive.`)
    }
    expect(errorText('quotaExceeded', { ...info, photosCanHelp: false })).toBe(`${only} Changes stay on this device.`)
  })

  it('when Include photos and videos is off on this device already', () => {
    const off = { ...info, photosCanHelp: false }
    expect(statusText(view({ status: full }), String, off).startsWith(`${only} Changes`)).toBe(true)
    expect(statusText(view({ status: { ...EMPTY_STATUS, lastError: 'quotaExceeded' } }), String, off)).toBe(`${only} Changes stay on this device.`)
    expect(statusText({ ...invited, status: full }, String, off).startsWith(`${owners} Changes`)).toBe(true)
  })
})

describe('the other codes a person can act on (#461)', () => {
  it('have words of their own, also under CloudKit\u2019s names, which a failed record carries', () => {
    for (const code of ['networkFailure', 'serverResponseLost']) {
      expect(errorText(code)).toBe(WAITING_FOR_CONNECTION)
      expect(sharingErrorText(code)).toBe(sharingErrorText('networkUnavailable'))
    }
    for (const code of ['notAuthenticated', 'accountChanged', 'accountTemporarilyUnavailable', 'permissionFailure']) {
      expect(errorText(code)).not.toContain(code)
    }
    expect(sharingErrorText('accountTemporarilyUnavailable')).toBe('iCloud needs attention in the Settings app. Open it, then try again.')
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
