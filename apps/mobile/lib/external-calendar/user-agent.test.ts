import { describe, expect, it } from 'vitest'
import { buildFeedUserAgent } from './user-agent'

describe('R2 User-Agent', () => {
  it('names the app, says why, and carries no household data', () => {
    expect(buildFeedUserAgent('1.8.0')).toBe('OpenSlate/1.8.0 (calendar subscription; +https://github.com/KurtLehnardt/OpenSlate)')
  })

  it('refuses a version string that is not plain', () => {
    expect(buildFeedUserAgent('1.0 (evil)\r\nX: y')).toBe('OpenSlate/0 (calendar subscription; +https://github.com/KurtLehnardt/OpenSlate)')
  })
})
