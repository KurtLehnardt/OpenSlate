// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
const actions = vi.hoisted(() => ({ importFromGoogleDrive: vi.fn(), importFromGooglePhotos: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/app/(dashboard)/photos/actions', () => actions)
// Every tab is shown, so a test needs no tab switch.
vi.mock('@/components/ui/tabs', () => {
  const Plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children)
  return { Tabs: Plain, TabsList: Plain, TabsTrigger: Plain, TabsContent: Plain }
})

import { CloudPhotoPicker } from '@/components/photos/cloud-photo-picker'
import { usePushSubscription } from '@/lib/hooks/use-push-subscription'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement

const render = (node: ReactNode) => act(async () => root.render(node))

beforeEach(() => {
  vi.clearAllMocks()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('import messages', () => {
  const button = (text: RegExp) => [...container.querySelectorAll('button')].find((b) => text.test(b.textContent ?? ''))!
  const click = (target: HTMLElement) => act(async () => target.click())
  const picker = (drive: boolean) =>
    createElement(CloudPhotoPicker, {
      householdId: 'house-1',
      memberId: 'mem-1',
      driveConnected: drive,
      photosConnected: !drive,
      onImported: () => {},
    })

  async function importTwoFromPhotos() {
    vi.useFakeTimers()
    const item = (id: string) => ({
      id,
      mediaFile: { baseUrl: `https://lh3.googleusercontent.com/${id}`, mimeType: 'image/jpeg', filename: id },
    })
    vi.stubGlobal('open', () => ({ closed: false, close: () => {} }))
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url.includes('mode=create-session')
          ? { sessionId: 's', pickerUri: 'https://photos.google.com/p' }
          : url.includes('mode=poll')
            ? { mediaItemsSet: true }
            : { mediaItems: [item('a'), item('b')] }
      )
    )
    await render(picker(false))
    await click(button(/Pick Photos/))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    toast.success.mockClear() // "2 photos ready to import"
    await click(button(/Import 2 Photos/))
  }

  async function importTwoFromDrive() {
    vi.stubGlobal('fetch', async () => Response.json({ files: [{ id: 'a', name: 'pic-a' }, { id: 'b', name: 'pic-b' }] }))
    await render(picker(true))
    await click(button(/pic-a/))
    await click(button(/pic-b/))
    await click(button(/^Import/))
  }

  const sources = [
    ['Google Photos', actions.importFromGooglePhotos, importTwoFromPhotos],
    ['Google Drive', actions.importFromGoogleDrive, importTwoFromDrive],
  ] as const

  it.each(sources)('%s: nothing imported is an error', async (_name, action, run) => {
    action.mockResolvedValue({ imported: 0 })
    await run()
    expect(toast.error.mock.calls).toEqual([['No photos were imported']])
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each(sources)('%s: a skipped photo is a warning with both numbers', async (_name, action, run) => {
    action.mockResolvedValue({ imported: 1 })
    await run()
    expect(toast.warning.mock.calls).toEqual([['Imported 1 of 2 photos']])
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each(sources)('%s: everything imported is a success', async (_name, action, run) => {
    action.mockResolvedValue({ imported: 2 })
    await run()
    expect(toast.success.mock.calls).toEqual([['Imported 2 photos']])
  })
})

describe('usePushSubscription', () => {
  let current: ReturnType<typeof usePushSubscription>
  let browserSubscription: { unsubscribe: () => Promise<boolean> } | null

  const unsubscribe = vi.fn(async () => {
    browserSubscription = null
    return true
  })

  function Probe({ onSubscribe }: { onSubscribe: () => Promise<boolean> }) {
    const value = usePushSubscription({ onSubscribe })
    useEffect(() => {
      current = value
    })
    return null
  }

  beforeEach(() => {
    browserSubscription = null
    const pushManager = {
      getSubscription: async () => browserSubscription,
      subscribe: async () => (browserSubscription = { unsubscribe }),
    }
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'AAAA')
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: async () => 'granted' })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager }) },
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'serviceWorker')
  })

  it('is on when the server saved the subscription', async () => {
    await render(createElement(Probe, { onSubscribe: async () => true }))
    await act(() => current.subscribe())
    expect(current.isSubscribed).toBe(true)
    expect(unsubscribe).not.toHaveBeenCalled()
  })

  it('stays off when the server refuses, also after a reload', async () => {
    await render(createElement(Probe, { onSubscribe: async () => false }))
    await act(() => current.subscribe())
    expect(current.isSubscribed).toBe(false)
    expect(current.loading).toBe(false)
    expect(browserSubscription).toBeNull()
  })

  it('stays off when the request fails', async () => {
    await render(createElement(Probe, { onSubscribe: () => Promise.reject(new Error('offline')) }))
    await act(() => expect(current.subscribe()).rejects.toThrow('offline'))
    expect(current.isSubscribed).toBe(false)
    expect(browserSubscription).toBeNull()
  })
})
