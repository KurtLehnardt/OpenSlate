import { describe, it, expect } from 'vitest'
import { decideScanFallback } from '@/lib/ocr/scan-fallback'

describe('decideScanFallback', () => {
  it('does nothing when the AI scan succeeded', () => {
    expect(decideScanFallback({})).toEqual({ fallback: false, message: '' })
    expect(decideScanFallback({ error: '' }).fallback).toBe(false)
    expect(decideScanFallback({ error: null }).fallback).toBe(false)
  })

  it('falls back when the AI key is not configured (the reported bug)', () => {
    const d = decideScanFallback({ error: 'ANTHROPIC_API_KEY not configured' })
    expect(d.fallback).toBe(true)
    expect(d.reason).toBe('ai_not_configured')
  })

  it('falls back when the monthly allowance is used up', () => {
    for (const error of [
      "You've used all 10 AI recipe scans this month on the Free plan.",
      "This month's AI allowance for the Free plan is used up. It resets at the start of next month.",
      'Monthly limit reached',
    ]) {
      const d = decideScanFallback({ error })
      expect(d.fallback).toBe(true)
      expect(d.reason).toBe('ai_quota')
    }
  })

  it('falls back when the request threw (offline, server error, body too large)', () => {
    const d = decideScanFallback({ thrown: true })
    expect(d.fallback).toBe(true)
    expect(d.reason).toBe('ai_unavailable')
  })

  it('falls back when the AI found no recipe, with its own message', () => {
    const d = decideScanFallback({ error: 'No recipe found in image' })
    expect(d.fallback).toBe(true)
    expect(d.reason).toBe('ai_no_recipe')
    expect(d.message).toMatch(/found no recipe/)
  })

  it('falls back on any other provider failure', () => {
    for (const error of ['AI provider error: overloaded', 'Unexpected token < in JSON', '529']) {
      const d = decideScanFallback({ error })
      expect(d.fallback).toBe(true)
      expect(d.reason).toBe('ai_unavailable')
    }
  })

  it('does not fall back for session or household problems, and returns the error', () => {
    for (const error of ['Not authenticated', 'You are not a member of this household']) {
      const d = decideScanFallback({ error })
      expect(d.fallback).toBe(false)
      expect(d.message).toBe(error)
    }
  })

  it('keeps the specific AI error in the notice (metering "not set up")', () => {
    const msg = 'Usage metering is not set up on this server. An administrator needs to apply the latest database migrations.'
    const d = decideScanFallback({ error: msg })
    expect(d.fallback).toBe(true)
    expect(d.reason).toBe('ai_not_configured')
    expect(d.message).toContain(msg)
    expect(d.message).toMatch(/Reading the photo on this device instead\.$/)
  })

  it('keeps the specific allowance message', () => {
    const msg = "This month's AI allowance for the Free plan is used up. It resets at the start of next month."
    expect(decideScanFallback({ error: msg }).message).toContain(msg)
  })

  it('does not show technical errors to the user', () => {
    for (const error of ['Unexpected token < in JSON at position 0', 'fetch failed', 'AI provider error: overloaded', '529']) {
      const d = decideScanFallback({ error })
      expect(d.message).not.toContain(error)
      expect(d.message).toMatch(/this device/)
    }
  })

  it('every fallback message says the photo is read on this device', () => {
    for (const error of ['ANTHROPIC_API_KEY not configured', 'limit', 'boom', 'No recipe found in image']) {
      expect(decideScanFallback({ error }).message).toMatch(/this device/)
    }
  })
})
