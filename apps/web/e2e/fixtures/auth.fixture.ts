import { test as base, type Page } from '@playwright/test'

/**
 * Mock Supabase user and session objects used to intercept auth endpoints.
 */
export const mockUser = {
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

export const mockSession = {
  access_token: 'e2e-mock-access-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'e2e-mock-refresh-token',
  user: mockUser,
}

export const mockMember = {
  id: 'e2e-member-001',
  household_id: 'e2e-household-001',
  user_id: mockUser.id,
  name: 'Test User',
  color: '#3B82F6',
  role: 'admin',
  avatar_url: null,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}

export const mockHousehold = {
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

/**
 * Sets up route interception for all Supabase auth and data endpoints so tests
 * can run without a live Supabase instance.
 */
async function mockSupabaseAuth(page: Page) {
  // Auth: getUser / getSession / token refresh
  await page.route('**/auth/v1/user', async (route) => {
    await route.fulfill({ json: mockUser })
  })

  await page.route('**/auth/v1/token**', async (route) => {
    await route.fulfill({ json: { ...mockSession } })
  })

  await page.route('**/auth/v1/signup', async (route) => {
    await route.fulfill({ json: { user: mockUser, session: mockSession } })
  })

  await page.route('**/auth/v1/logout', async (route) => {
    await route.fulfill({ json: {} })
  })
}

/**
 * Intercepts common data queries so dashboard pages render with mock data.
 */
async function mockSupabaseData(page: Page) {
  // Members query
  await page.route('**/rest/v1/members**', async (route) => {
    const url = route.request().url()
    if (url.includes('user_id')) {
      await route.fulfill({ json: [mockMember] })
    } else {
      await route.fulfill({ json: [mockMember] })
    }
  })

  // Households query
  await page.route('**/rest/v1/households**', async (route) => {
    await route.fulfill({ json: [mockHousehold] })
  })

  // Events
  await page.route('**/rest/v1/events**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Synced events
  await page.route('**/rest/v1/synced_events**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Synced calendars
  await page.route('**/rest/v1/synced_calendars**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Tasks
  await page.route('**/rest/v1/tasks**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Task completions
  await page.route('**/rest/v1/task_completions**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Lists
  await page.route('**/rest/v1/lists**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // List items
  await page.route('**/rest/v1/list_items**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Meals
  await page.route('**/rest/v1/meals**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Recipes
  await page.route('**/rest/v1/recipes**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Albums / media
  await page.route('**/rest/v1/albums**', async (route) => {
    await route.fulfill({ json: [] })
  })

  await page.route('**/rest/v1/media**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Imports
  await page.route('**/rest/v1/imports**', async (route) => {
    await route.fulfill({ json: [] })
  })

  // Storage signed URLs
  await page.route('**/storage/v1/**', async (route) => {
    await route.fulfill({ json: { signedURL: '' } })
  })
}

/**
 * Intercepts external API calls (Claude, Kroger, Google, OpenWeather).
 */
async function mockExternalAPIs(page: Page) {
  await page.route('**/api.anthropic.com/**', async (route) => {
    await route.fulfill({ status: 200, json: { content: [{ text: 'Mock AI response' }] } })
  })

  await page.route('**/api.kroger.com/**', async (route) => {
    await route.fulfill({ status: 200, json: { data: [] } })
  })

  await page.route('**/googleapis.com/**', async (route) => {
    await route.fulfill({ status: 200, json: {} })
  })

  await page.route('**/api.openweathermap.org/**', async (route) => {
    await route.fulfill({ status: 200, json: { main: { temp: 72 }, weather: [{ description: 'clear' }] } })
  })
}

/**
 * Extended test fixture providing an `authenticatedPage` that has Supabase
 * auth and data mocked, plus external APIs intercepted.
 */
export const test = base.extend<{ authenticatedPage: Page }>({
  authenticatedPage: async ({ page }, use) => {
    await mockSupabaseAuth(page)
    await mockSupabaseData(page)
    await mockExternalAPIs(page)
    await use(page)
  },
})

export { expect } from '@playwright/test'
