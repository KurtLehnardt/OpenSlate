import { describe, it, expect, afterEach, vi } from 'vitest'
import { isE2ETestMode } from '@/lib/e2e-helpers'

/**
 * isE2ETestMode() gates the auth bypass used by middleware, the server
 * Supabase client and the admin Supabase client. It must be impossible to
 * turn authentication off in a production build.
 */
describe('isE2ETestMode', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('is enabled in non-production when the flag is set', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('E2E_TEST_MODE', 'true')
    expect(isE2ETestMode()).toBe(true)
  })

  it('is disabled in production even when the flag is set', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('E2E_TEST_MODE', 'true')
    expect(isE2ETestMode()).toBe(false)
  })

  it('is disabled when the flag is absent or not exactly "true"', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('E2E_TEST_MODE', '')
    expect(isE2ETestMode()).toBe(false)
    vi.stubEnv('E2E_TEST_MODE', '1')
    expect(isE2ETestMode()).toBe(false)
  })
})
