import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openURL: vi.fn(async (_url: string) => true),
  openBrowserAsync: vi.fn(async (_url: string) => ({ type: 'opened' })),
}))
vi.mock('react-native', () => ({ Linking: { openURL: mocks.openURL } }))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: mocks.openBrowserAsync }))

import { openIssueUrl } from './open-issue'

describe('openIssueUrl', () => {
  beforeEach(() => vi.clearAllMocks())

  it('hands the link to the system, never to an in-app browser (age rating, #216)', async () => {
    await openIssueUrl('https://github.com/x')
    expect(mocks.openURL).toHaveBeenCalledWith('https://github.com/x')
    expect(mocks.openBrowserAsync).not.toHaveBeenCalled()
  })

  it('passes a failure to open on to the caller, which offers Share instead', async () => {
    mocks.openURL.mockRejectedValueOnce(new Error('no handler'))
    await expect(openIssueUrl('https://github.com/y')).rejects.toThrow('no handler')
  })
})
