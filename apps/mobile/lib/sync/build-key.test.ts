/**
 * The build key household sync is given (lib/app-info.ts, appBuildKey) against the
 * engine's build-keyed behaviour (architecture review H1): the quarantine recheck,
 * the retry of held-back records and the file attempt reset (#345) all happen once
 * per new build. Every build made by scripts/ios-device-install.sh used to report
 * build "1", so installing a newer one never counted as an update; with the commit
 * and build time in the key it does.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-application', () => ({ nativeApplicationVersion: null, nativeBuildVersion: null }))
vi.mock('expo-constants', () => ({ default: { expoConfig: undefined, manifest2: undefined } }))

import { appBuildKey, type AppVersionInfo } from '../app-info'
import type { BackupRow } from '../db/row-validator'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair } from './testing/device'

/** Two installs from scripts/ios-device-install.sh, as this change stamps them. */
const sideloaded = (over: Partial<AppVersionInfo>): string =>
  appBuildKey({ version: '1.0.0', build: '569', sha: '2c5bdf0', builtAt: '20261223T174500Z', ...over })
const FIRST = sideloaded({})
/** The same commit built again later, for example after a local fix that was not committed. */
const REBUILT = sideloaded({ sha: '2c5bdf0-dirty', builtAt: '20261224T090000Z' })
/** What every sideloaded build used to report. */
const OLD_KEY = appBuildKey({ version: '1.0.0', build: '1', sha: '', builtAt: '' })

const refuses =
  (name: string) =>
  (table: string, row: Readonly<BackupRow>): string | null =>
    table === 'lists' && row.name === name ? 'refused by this build' : null

const heldBack = async (d: { kv(k: string): Promise<string | null> }) =>
  JSON.parse((await d.kv('sync.heldBack')) ?? '{}') as Record<string, { build: string }>

describe('the sync build key of sideloaded builds (H1)', () => {
  it('differs between two sideloaded installs, where the old key did not', () => {
    expect(OLD_KEY).toBe('1.0.0 (1)')
    expect(FIRST).not.toBe(REBUILT)
  })

  it('with the old key an update is not seen: the quarantine is not checked again', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { build: OLD_KEY, engine: { extraValidate: refuses('Party') } } })
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Party' })
    await ipad.sync()
    await phone.sync()
    expect((await phone.quarantine()).map((q) => q.record_name)).toEqual(['lists:l2'])
    // A newer sideloaded build that accepts the list, but reporting the same build "1".
    phone.remake({ build: OLD_KEY, extraValidate: undefined })
    await phone.sync()
    expect((await phone.quarantine()).map((q) => q.record_name)).toEqual(['lists:l2'])
  })

  it('with the new key installing another build checks the quarantine again', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { build: FIRST, engine: { extraValidate: refuses('Party') } } })
    await ipad.insert('lists', { id: 'l2', household_id: 'h1', name: 'Party' })
    await ipad.sync()
    await phone.sync()
    expect((await phone.quarantine()).map((q) => q.record_name)).toEqual(['lists:l2'])
    phone.remake({ build: REBUILT, extraValidate: undefined })
    await phone.sync()
    expect(await phone.quarantine()).toEqual([])
    expect((await phone.get('lists', 'l2'))?.name).toBe('Party')
  })

  it('with the new key installing another build tries held-back records again', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck, { phone: { build: FIRST } })
    await phone.insert('lists', { id: 'x'.repeat(300), household_id: 'h1', name: 'Too long' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(Object.values(await heldBack(phone)).map((e) => e.build)).toEqual([FIRST])
    phone.remake({ build: REBUILT })
    await phone.sync()
    // Tried again on the new build (and held back again: the id is still not a valid name).
    expect(Object.values(await heldBack(phone)).map((e) => e.build)).toEqual([REBUILT])
  })

  it('with the new key installing another build tries again the files it gave up on (#345)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { build: FIRST } })
    const bad = await ipad.addPhoto('a0')
    await ipad.sync()
    ck.inject({ method: 'downloadFile', code: 'fileSystemError', record: `file:photo:${bad}`, user: 'parent2', times: 99 })
    for (let i = 0; i < 8; i++) await phone.sync()
    expect(await phone.db.get('SELECT attempts FROM sync_files WHERE name = ?', [bad])).toEqual({ attempts: 5 })
    ck.clearInjections()
    // Same key: still given up on.
    phone.remake({ build: FIRST })
    await phone.sync()
    expect(phone.hasFile('photo', bad)).toBe(false)
    phone.remake({ build: REBUILT })
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', bad)).toBe(true)
  })
})
