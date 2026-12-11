import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openURL: vi.fn(async () => true),
  openBrowserAsync: vi.fn(async () => ({ type: 'opened' })),
}))
vi.mock('react-native', () => ({ Linking: { openURL: mocks.openURL } }))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: mocks.openBrowserAsync }))

import { openSourceUrl } from './open-source-url'

describe('openSourceUrl', () => {
  beforeEach(() => vi.clearAllMocks())

  it('opens an http(s) link in the in-app browser', async () => {
    expect(await openSourceUrl('https://chili.example.com/r')).toBe(true)
    expect(mocks.openBrowserAsync).toHaveBeenCalledWith('https://chili.example.com/r')
    expect(mocks.openURL).not.toHaveBeenCalled()
  })

  it('falls back to the system opener when the in-app browser fails', async () => {
    mocks.openBrowserAsync.mockRejectedValueOnce(new Error('no'))
    expect(await openSourceUrl('http://a.example.com/')).toBe(true)
    expect(mocks.openURL).toHaveBeenCalledWith('http://a.example.com/')
  })

  it.each([null, undefined, '', 'javascript:alert(1)', 'file:///etc/passwd', 'https://a.example.com/a b', 'tel:123'])(
    'refuses %s without opening anything',
    async (bad) => {
      expect(await openSourceUrl(bad)).toBe(false)
      expect(mocks.openBrowserAsync).not.toHaveBeenCalled()
      expect(mocks.openURL).not.toHaveBeenCalled()
    }
  )
})
