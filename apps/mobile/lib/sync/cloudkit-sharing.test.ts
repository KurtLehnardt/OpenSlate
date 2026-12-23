/**
 * The household share and invitations over the native module (CloudKitSharing in
 * ./cloudkit-transport.ts; docs/specs/household-sync.md 4.2, 5, 7.3, 7.4; phase 4): the
 * envelopes become values or SharingError with CloudKit's code, the native shapes become
 * the runtime's, the anchor and sizes are clamped, a hung call fails as responseLost
 * except the sharing sheet (it waits on the person), and the event only wakes.
 */
import { describe, expect, it, vi } from 'vitest'
import type { HouseholdSharingModule, NativeResult } from '../../modules/openslate-household-sync'
import { SharingError } from './types'

vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
const { asInvitation, asParticipant, CloudKitSharing, createCloudKitSharing } = await import('./cloudkit-transport')
type SharingNative = import('./cloudkit-transport').SharingNative

const ZONE = { zoneName: 'household', ownerName: '_owner' }
const ok = <T,>(value: T): Promise<NativeResult<T>> => Promise.resolve({ value })
const fail = (code: string, retryAfterSeconds?: number): Promise<NativeResult<never>> => Promise.resolve({ error: { code, message: 'why', retryAfterSeconds } })

const NATIVE_INVITATION = { id: 'i1', title: 'Home', ownerName: 'Alex Doe', url: 'https://www.icloud.com/share/x', zoneName: 'household', zoneOwner: '_owner', isOwner: false }

function native(over: Partial<HouseholdSharingModule> & { addListener?: SharingNative['addListener'] } = {}) {
  const calls: { method: string; args: unknown[] }[] = []
  const notScripted = (method: string) => () => Promise.reject(new Error(`${method} not scripted`))
  const base: SharingNative = {
    isConfigured: () => true,
    ensureShare: notScripted('ensureShare'),
    resetPublicPermission: notScripted('resetPublicPermission'),
    presentShareSheet: notScripted('presentShareSheet'),
    participants: notScripted('participants'),
    removeParticipant: notScripted('removeParticipant'),
    stopSharing: notScripted('stopSharing'),
    takePendingInvitation: notScripted('takePendingInvitation'),
    fetchInvitation: notScripted('fetchInvitation'),
    acceptInvitation: notScripted('acceptInvitation'),
    leaveShare: notScripted('leaveShare'),
    qrCodePng: notScripted('qrCodePng'),
  }
  const mod = { ...base, ...over } as SharingNative
  const spied = new Proxy(mod, {
    get(target, prop: string) {
      const fn = (target as unknown as Record<string, unknown>)[prop]
      if (typeof fn !== 'function') return fn
      return (...args: unknown[]) => {
        calls.push({ method: prop, args })
        return (fn as (...a: unknown[]) => unknown)(...args)
      }
    },
  })
  return { mod: spied, calls }
}

describe('CloudKitSharing', () => {
  it('ensureShare: the link and the public permission; an unknown permission counts as public', async () => {
    const n = native({ ensureShare: () => ok({ url: 'https://www.icloud.com/share/x', publicPermission: 'none' }) })
    const s = new CloudKitSharing(n.mod)
    expect(await s.ensureShare(ZONE, 'Home')).toEqual({ url: 'https://www.icloud.com/share/x', publicPermission: 'none' })
    expect(n.calls).toEqual([{ method: 'ensureShare', args: [ZONE, 'Home'] }])
    const odd = new CloudKitSharing(native({ ensureShare: () => ok({ url: 'u', publicPermission: 'everyone' }) }).mod)
    expect((await odd.ensureShare(ZONE, 'Home')).publicPermission).toBe('readWrite')
    await expect(new CloudKitSharing(native({ ensureShare: () => ok({ url: '', publicPermission: 'none' }) }).mod).ensureShare(ZONE, 'x')).rejects.toMatchObject({ code: 'internalError' })
  })

  it('resetPublicPermission maps the module answers', async () => {
    for (const [answer, out] of [['reset', 'reset'], ['none', 'none'], ['noShare', 'no_share']] as const) {
      expect(await new CloudKitSharing(native({ resetPublicPermission: () => ok(answer) }).mod).resetPublicPermission(ZONE)).toBe(out)
    }
    await expect(new CloudKitSharing(native({ resetPublicPermission: () => ok('maybe') }).mod).resetPublicPermission(ZONE)).rejects.toBeInstanceOf(SharingError)
  })

  it('a CloudKit failure is a SharingError with its code and retry time', async () => {
    const s = new CloudKitSharing(native({ stopSharing: () => fail('requestRateLimited', 12) }).mod)
    const err = await s.stopSharing(ZONE).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SharingError)
    expect(err).toMatchObject({ code: 'requestRateLimited', retryAfterSeconds: 12, message: 'requestRateLimited: why' })
    // A native call that throws (bad arguments) is internalError, not a CloudKit answer.
    const thrown = new CloudKitSharing(native({ leaveShare: () => Promise.reject(new Error('boom')) }).mod)
    await expect(thrown.leaveShare(ZONE)).rejects.toMatchObject({ code: 'internalError' })
  })

  it('the sharing sheet gets the anchor in window coordinates, or {} for the middle of the screen; it is never timed out', async () => {
    vi.useFakeTimers()
    try {
      let resolveSheet: (v: NativeResult<{ changed: boolean }>) => void = () => undefined
      const n = native({ presentShareSheet: () => new Promise((r) => (resolveSheet = r)) })
      const s = new CloudKitSharing(n.mod, { timeoutMs: 1000 })
      const open = s.presentShareSheet(ZONE, { x: 10, y: 20, width: 100, height: 44 })
      await vi.advanceTimersByTimeAsync(60_000)
      resolveSheet({ value: { changed: true } })
      expect(await open).toEqual({ changed: true })
      expect(n.calls[0].args).toEqual([ZONE, { x: 10, y: 20, width: 100, height: 44 }])
      const second = s.presentShareSheet(ZONE, { x: Number.NaN, y: 0, width: 1, height: 1 })
      resolveSheet({ value: { changed: false } })
      expect(await second).toEqual({ changed: false })
      expect(n.calls[1].args).toEqual([ZONE, {}])
    } finally {
      vi.useRealTimers()
    }
  })

  it('any other call that never answers fails as responseLost', async () => {
    vi.useFakeTimers()
    try {
      const s = new CloudKitSharing(native({ participants: () => new Promise(() => undefined) }).mod, { timeoutMs: 1000 })
      const p = s.participants(ZONE).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      expect(await p).toMatchObject({ code: 'responseLost' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('participants: owner, statuses and this device', async () => {
    const s = new CloudKitSharing(
      native({
        participants: () =>
          ok([
            { id: 'a', name: 'Alex Doe', role: 'owner', status: 'accepted', isCurrentUser: true },
            { id: 'b', name: '', role: 'privateUser', status: 'pending', isCurrentUser: false },
            { id: 'c', name: 'Sam', role: 'privateUser', status: 'accepted', isCurrentUser: false },
            { id: 'd', name: 'Gone', role: 'privateUser', status: 'removed', isCurrentUser: false },
            { id: 'e', name: 'Odd', role: 'publicUser', status: 'weird', isCurrentUser: false },
          ]),
      }).mod
    )
    expect(await s.participants(ZONE)).toEqual([
      { id: 'a', name: 'Alex Doe', owner: true, status: 'joined', me: true },
      { id: 'b', name: '', owner: false, status: 'invited', me: false },
      { id: 'c', name: 'Sam', owner: false, status: 'joined', me: false },
      { id: 'd', name: 'Gone', owner: false, status: 'removed', me: false },
      { id: 'e', name: 'Odd', owner: false, status: 'unknown', me: false },
    ])
    expect(() => asParticipant({ name: 'x' })).toThrow(SharingError)
  })

  it('invitations: taken from the slot (null when empty), fetched for a pasted link, accepted into a zone', async () => {
    const n = native({
      takePendingInvitation: () => ok(null),
      fetchInvitation: () => ok(NATIVE_INVITATION),
      acceptInvitation: () => ok({ zoneName: 'household', ownerName: '_owner' }),
    })
    const s = new CloudKitSharing(n.mod)
    expect(await s.takePendingInvitation()).toBeNull()
    expect(await s.fetchInvitation('https://www.icloud.com/share/x')).toEqual({
      id: 'i1',
      title: 'Home',
      ownerName: 'Alex Doe',
      url: 'https://www.icloud.com/share/x',
      zone: ZONE,
      isOwner: false,
    })
    expect(await s.acceptInvitation('i1')).toEqual(ZONE)
    expect(n.calls.map((c) => [c.method, ...c.args])).toEqual([['takePendingInvitation'], ['fetchInvitation', 'https://www.icloud.com/share/x'], ['acceptInvitation', 'i1']])
    expect(() => asInvitation({ ...NATIVE_INVITATION, id: '' })).toThrow(SharingError)
    expect(asInvitation({ ...NATIVE_INVITATION, title: 3, isOwner: 'yes' })).toMatchObject({ title: '', isOwner: false })
  })

  it('the QR code: a clamped size, and only a file URI is taken', async () => {
    const n = native({ qrCodePng: () => ok('file:///caches/household-invite/a.png') })
    const s = new CloudKitSharing(n.mod)
    expect(await s.qrCode('https://www.icloud.com/share/x', 9000)).toBe('file:///caches/household-invite/a.png')
    expect(n.calls[0].args).toEqual(['https://www.icloud.com/share/x', 2048])
    await expect(new CloudKitSharing(native({ qrCodePng: () => ok('https://evil.example/qr.png') }).mod).qrCode('x', 600)).rejects.toMatchObject({ code: 'internalError' })
  })

  it('the event only wakes the caller, and stops when unsubscribed; without addListener it is a no-op', () => {
    const remove = vi.fn()
    let fire: () => void = () => undefined
    const addListener = vi.fn((_e: 'onInvitation', fn: () => void) => {
      fire = fn
      return { remove }
    })
    const s = new CloudKitSharing(native({ addListener }).mod)
    const woken = vi.fn()
    const off = s.onInvitation(woken)
    expect(addListener).toHaveBeenCalledWith('onInvitation', expect.any(Function))
    fire()
    expect(woken).toHaveBeenCalledTimes(1)
    off()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(new CloudKitSharing(native().mod).onInvitation(woken)()).toBeUndefined()
  })

  it('createCloudKitSharing is null without the module, or in a build without household sync', () => {
    expect(createCloudKitSharing(null)).toBeNull()
    expect(createCloudKitSharing({ ...native().mod, isConfigured: () => false })).toBeNull()
    expect(
      createCloudKitSharing({
        ...native().mod,
        isConfigured: () => {
          throw new Error('x')
        },
      })
    ).toBeNull()
    expect(createCloudKitSharing(native().mod)).toBeInstanceOf(CloudKitSharing)
  })
})
