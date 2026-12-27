/**
 * Changing the text size and spacing (#255) while reads and writes are slow or fail, and Retry after a failed
 * launch, with the real query client (here because this project has one copy of React for it).
 */
import { act, createElement } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '../../components/testing/mount'
import type { TextDisplay } from '../../lib/text-size'

const h = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), log: vi.fn(), broken: false }))
vi.mock('../../lib/text-size-store', () => ({ loadTextDisplay: h.load, saveTextDisplay: h.save }))
vi.mock('../../lib/db/client', () => {
  const open = async () => {
    if (h.broken) throw new Error('disk I/O error')
    return {}
  }
  return { getDb: open, getRepos: open }
})
vi.mock('../../lib/logger', () => ({ logError: h.log }))

const { TEXT_DISPLAY_KEY, useSetTextDisplay, useTextDisplay } = await import('../../hooks/useTextDisplay')
const { HouseholdProvider, useHousehold } = await import('../../contexts/HouseholdContext')

const STORED: TextDisplay = { textSize: 'large', spacing: 'compact' }
/** Long enough for the query client to tell its readers (it batches on a timer). */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)))

let client: QueryClient
beforeEach(() => {
  h.load.mockReset().mockResolvedValue(STORED)
  h.save.mockReset().mockResolvedValue(undefined)
  h.log.mockReset()
  h.broken = false
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } } })
})
afterEach(() => client.clear())

let shown: TextDisplay
let set: ReturnType<typeof useSetTextDisplay>
function Settings() {
  shown = useTextDisplay()
  set = useSetTextDisplay()
  return null
}
const app = () => mount(createElement(QueryClientProvider, { client }, createElement(Settings)))

it('keeps what is stored when a tap comes before the first read', async () => {
  h.load.mockReturnValueOnce(new Promise(() => {}))
  app()
  await act(() => set({ spacing: 'roomy' }))
  expect(h.save).toHaveBeenCalledWith(expect.anything(), { textSize: 'large', spacing: 'roomy' })
})

it('shows what is stored again when the write fails', async () => {
  app()
  await settle()
  h.save.mockRejectedValue(new Error('disk full'))
  await act(() => set({ textSize: 'xlarge' }))
  await settle()
  expect(shown).toEqual(STORED)
  expect(h.log).toHaveBeenCalledWith('text-display', expect.any(Error), { op: 'save' })
})

it('keeps the last choice when an older read lands after it', async () => {
  app()
  await settle()
  // The read that follows an earlier write is still on its way.
  let land: (value: TextDisplay) => void = () => {}
  h.load.mockReturnValueOnce(new Promise<TextDisplay>((resolve) => (land = resolve)))
  await act(async () => void client.invalidateQueries({ queryKey: TEXT_DISPLAY_KEY }))
  await act(() => set({ textSize: 'xlarge' }))
  await act(async () => land(STORED))
  await settle()
  expect(shown.textSize).toBe('xlarge')
})

it('reads the failed queries again on Retry, and leaves the others alone', async () => {
  h.broken = true
  const failed = vi.fn().mockRejectedValueOnce(new Error('disk I/O error')).mockResolvedValue('stored')
  const healthy = vi.fn().mockResolvedValue('kept')
  let retry: () => Promise<void> = async () => {}
  let read: string | undefined
  function Screen() {
    retry = useHousehold().retry
    read = useQuery({ queryKey: ['failed'], queryFn: failed }).data
    useQuery({ queryKey: ['healthy'], queryFn: healthy })
    return null
  }
  mount(createElement(QueryClientProvider, { client }, createElement(HouseholdProvider, null, createElement(Screen))))
  await settle()
  expect(read).toBeUndefined()
  await act(() => retry())
  await settle()
  expect(read).toBe('stored')
  expect(healthy).toHaveBeenCalledTimes(1)
})
