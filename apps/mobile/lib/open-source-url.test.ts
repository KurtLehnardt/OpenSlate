import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openURL: vi.fn(async (_url: string) => true),
  openBrowserAsync: vi.fn(async (_url: string) => ({ type: 'opened' })),
}))
vi.mock('react-native', () => ({ Linking: { openURL: mocks.openURL } }))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: mocks.openBrowserAsync }))

import { lowerScheme, openSourceUrl } from './open-source-url'

describe('openSourceUrl', () => {
  beforeEach(() => vi.clearAllMocks())

  it('opens an http(s) link in the system browser, never an in-app browser (age rating, #216)', async () => {
    expect(await openSourceUrl('https://chili.example.com/r')).toBe('opened')
    expect(mocks.openURL).toHaveBeenCalledWith('https://chili.example.com/r')
    expect(mocks.openBrowserAsync).not.toHaveBeenCalled()
  })

  it('lowercases the scheme only', async () => {
    expect(await openSourceUrl('HTTPS://Chili.Example.com/Vegan?X=1')).toBe('opened')
    expect(mocks.openURL).toHaveBeenCalledWith('https://Chili.Example.com/Vegan?X=1')
    expect(lowerScheme('HtTp://A/B')).toBe('http://A/B')
    expect(lowerScheme('https://a/HTTPS:')).toBe('https://a/HTTPS:')
  })

  it('reports failed when the system cannot open the link', async () => {
    mocks.openURL.mockRejectedValueOnce(new Error('no handler'))
    expect(await openSourceUrl('https://a.example.com/')).toBe('failed')
    expect(mocks.openBrowserAsync).not.toHaveBeenCalled()
  })

  it.each([null, undefined, '', 'javascript:alert(1)', 'file:///etc/passwd', 'https://a.example.com/a b', 'tel:123', 'https://a.example.com/\u0085'])(
    'refuses %s without opening anything',
    async (bad) => {
      expect(await openSourceUrl(bad)).toBe('refused')
      expect(mocks.openBrowserAsync).not.toHaveBeenCalled()
      expect(mocks.openURL).not.toHaveBeenCalled()
    }
  )
})
