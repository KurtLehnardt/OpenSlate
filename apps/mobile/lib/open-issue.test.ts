import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openURL: vi.fn(async () => true),
  openBrowserAsync: vi.fn(async () => ({ type: 'opened' })),
}))
vi.mock('react-native', () => ({ Linking: { openURL: mocks.openURL } }))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: mocks.openBrowserAsync }))

import { openIssueUrl } from './open-issue'

describe('openIssueUrl', () => {
  beforeEach(() => vi.clearAllMocks())

  it('uses the in-app browser by default setting', async () => {
    await openIssueUrl('https://github.com/x', true)
    expect(mocks.openBrowserAsync).toHaveBeenCalledWith('https://github.com/x')
    expect(mocks.openURL).not.toHaveBeenCalled()
  })

  it('uses Linking when the in-app browser is off', async () => {
    await openIssueUrl('https://github.com/x', false)
    expect(mocks.openURL).toHaveBeenCalledWith('https://github.com/x')
    expect(mocks.openBrowserAsync).not.toHaveBeenCalled()
  })

  it('falls back to Linking when the in-app browser fails', async () => {
    mocks.openBrowserAsync.mockRejectedValueOnce(new Error('no'))
    await openIssueUrl('https://github.com/x', true)
    expect(mocks.openURL).toHaveBeenCalledWith('https://github.com/x')
  })

  it('defaults to the in-app browser', async () => {
    await openIssueUrl('https://github.com/y')
    expect(mocks.openBrowserAsync).toHaveBeenCalled()
  })
})
