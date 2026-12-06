import { describe, expect, it } from 'vitest'
import { decideShellRoute, HOME_PATH, ONBOARDING_PATH, ROOT_PATH, shellRedirect } from './route'

const base = { loading: false, error: null, hasHousehold: true, onboardingComplete: true }

describe('decideShellRoute', () => {
  it('waits while loading, even during a retry after an error', () => {
    expect(decideShellRoute({ ...base, loading: true })).toBe('loading')
    expect(decideShellRoute({ ...base, loading: true, error: new Error('x') })).toBe('loading')
  })

  it('shows the error screen when the database failed to open', () => {
    expect(decideShellRoute({ ...base, error: new Error('open failed'), hasHousehold: false })).toBe('error')
  })

  it('keeps stale data when a background refresh fails after the household loaded', () => {
    expect(decideShellRoute({ ...base, error: new Error('refresh failed') })).toBe('ready')
    expect(decideShellRoute({ ...base, error: new Error('refresh failed'), onboardingComplete: false })).toBe('onboarding')
  })

  it('sends a fresh install to onboarding', () => {
    expect(decideShellRoute({ ...base, hasHousehold: false, onboardingComplete: false })).toBe('onboarding')
  })

  it('sends a household without onboarding_complete back to onboarding', () => {
    expect(decideShellRoute({ ...base, onboardingComplete: false })).toBe('onboarding')
  })

  it('treats a stray onboarding flag without a household as onboarding', () => {
    expect(decideShellRoute({ ...base, hasHousehold: false })).toBe('onboarding')
  })

  it('is ready with a household and onboarding_complete', () => {
    expect(decideShellRoute(base)).toBe('ready')
  })
})

describe('shellRedirect', () => {
  it('does nothing while loading', () => {
    expect(shellRedirect('loading', 'onboarding')).toBeNull()
    expect(shellRedirect('loading', '(tabs)')).toBeNull()
  })

  it('moves everything but the index to the error screen', () => {
    expect(shellRedirect('error', undefined)).toBeNull()
    expect(shellRedirect('error', '(tabs)')).toBe(ROOT_PATH)
  })

  it('keeps the wizard in place and pulls other routes into it', () => {
    expect(shellRedirect('onboarding', 'onboarding')).toBeNull()
    expect(shellRedirect('onboarding', '(tabs)')).toBe(ONBOARDING_PATH)
    expect(shellRedirect('onboarding', undefined)).toBe(ONBOARDING_PATH)
  })

  it('leaves the wizard once ready and leaves other routes alone', () => {
    expect(shellRedirect('ready', 'onboarding')).toBe(HOME_PATH)
    expect(shellRedirect('ready', '(tabs)')).toBeNull()
    expect(shellRedirect('ready', 'event')).toBeNull()
  })
})
