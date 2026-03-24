/**
 * Helpers for E2E test mode. When E2E_TEST_MODE=true, these provide
 * mock data so pages can render without a real Supabase backend.
 */

export function isE2ETestMode(): boolean {
  return process.env.E2E_TEST_MODE === 'true'
}

export const E2E_MOCK_USER = {
  id: 'e2e-user-001',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'test@skylite.app',
  email_confirmed_at: '2025-01-01T00:00:00Z',
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
}

export const E2E_MOCK_MEMBER = {
  id: 'e2e-member-001',
  household_id: 'e2e-household-001',
  user_id: 'e2e-user-001',
  name: 'Test User',
  color: '#3B82F6',
  role: 'admin',
  avatar_url: null,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}

export const E2E_MOCK_HOUSEHOLD = {
  id: 'e2e-household-001',
  name: 'Test Family',
  timezone: 'America/New_York',
  location_zip: '10001',
  location_name: 'New York',
  sleep_start: '21:00',
  sleep_end: '06:00',
  parental_lock_pin_hash: null,
  parental_lock_pin_salt: null,
  settings: {
    theme: 'light',
    time_format: '12h',
    default_event_duration_minutes: 60,
    screensaver_idle_timeout: 300000,
    screensaver_cycle_interval: 10000,
    screensaver_transition: 'fade',
    screensaver_photo_order: 'shuffle',
  },
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}
