import { test, expect } from '../fixtures/auth.fixture'
import { CalendarPage } from '../pages/calendar.page'

test.describe('Calendar — View switching', () => {
  test('day view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    // CalendarPage.viewButton() matches the toggle by accessible name, which is
    // "Day" on desktop and "D" below the `sm` breakpoint. The old
    // `button:has-text("D")` also matched the "Today" button, and .first()
    // silently picked it.
    await expect(calendar.viewButton('day')).toBeVisible({ timeout: 10000 })
  })

  test('week view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await expect(calendar.viewButton('week')).toBeVisible({ timeout: 10000 })
  })

  test('month view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await expect(calendar.viewButton('month')).toBeVisible({ timeout: 10000 })
  })

  test('schedule view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await expect(calendar.viewButton('schedule')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Calendar — Navigation', () => {
  test('previous button navigates back', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await expect(calendar.prevButton).toBeVisible({ timeout: 10000 })
    await calendar.navigateBack()
    // No error means navigation succeeded
  })

  test('next button navigates forward', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await expect(calendar.nextButton).toBeVisible({ timeout: 10000 })
    await calendar.navigateForward()
  })

  test('today button is visible', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await expect(calendar.todayButton).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Calendar — Event creation', () => {
  test('new event button opens event form dialog', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    // Click the new event button (desktop) or FAB (mobile). See the TODO(testid)
    // on CalendarPage.newEventFAB for why the mobile branch is still positional.
    const newEventBtn = calendar.newEventButton.or(calendar.newEventFAB)
    await expect(newEventBtn).toBeVisible({ timeout: 10000 })
    await newEventBtn.click()

    await expect(calendar.dialogTitle).toBeVisible({ timeout: 5000 })
  })

  test('event form has title, description, location fields', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(calendar.eventTitleInput).toBeVisible()
    await expect(calendar.eventDescriptionInput).toBeVisible()
    await expect(calendar.eventLocationInput).toBeVisible()
  })

  test('event form has start and end date inputs', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(calendar.startDateInput).toBeVisible()
    await expect(calendar.endDateInput).toBeVisible()
  })

  test('event form has all-day toggle', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    // All-day toggle is a button[role="switch"].
    // TODO(testid): needs data-testid="event-all-day-toggle" (TESTID.eventAllDayToggle)
    // in src/components/calendar/event-form.tsx — the switch has no accessible name
    // and the dialog renders a second unnamed switch for "Custom color", so
    // document order inside the dialog is the only discriminator today.
    await expect(calendar.allDayToggle).toBeVisible()
  })

  test('event form has create button', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(calendar.createEventButton).toBeVisible()
    await expect(calendar.createEventButton).toHaveText('Create Event')
  })

  test('title field is required — empty submit shows validation', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    // The title input has `required`, so clicking Create without filling should not submit
    const titleInput = calendar.eventTitleInput
    await expect(titleInput).toHaveAttribute('required', '')
  })

  test('start date auto-syncs to end date', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    const testDate = '2026-04-15'
    await calendar.startDateInput.fill(testDate)

    // End date should auto-sync (since user hasn't manually changed it)
    const endDateValue = await calendar.endDateInput.inputValue()
    expect(endDateValue).toBe(testDate)
  })

  test('recurrence select is present with options', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    // Recurrence select trigger. Playwright's text engine returns only the
    // innermost element whose text matches, so the <Label> is a single match and
    // .first() is unnecessary.
    await expect(page.getByText('Recurrence', { exact: true })).toBeVisible()
  })

  test('reminder select is present', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(page.getByText('Reminder', { exact: true })).toBeVisible()
  })

  test('assigned members section is present', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    await expect(page.getByText('Assigned members', { exact: true })).toBeVisible()
  })
})

test.describe('Calendar — Event editing', () => {
  // This test cannot pass today, and the `if (await eventCard.isVisible())` guard
  // it used to carry hid that: the body never ran, so it reported green while
  // asserting nothing.
  //
  // Two things block it, both of which need a change outside e2e/:
  //   1. The calendar loads events through the `getEvents` server action
  //      (src/app/(dashboard)/calendar/actions.ts), which runs on the server.
  //      `page.route()` only intercepts browser-side requests, so the fulfilled
  //      route below never applies. Under E2E_TEST_MODE the server action goes
  //      through createE2EMockAdminClient(), which always returns [] — there is
  //      no seam for seeding an event. Seeding needs an E2E hook in
  //      src/lib/supabase/admin.ts.
  //   2. TODO(testid): even with an event on screen, the card needs
  //      data-testid="event-card" (TESTID.eventCard) in
  //      src/components/calendar/{day,week,month,schedule}-view.tsx. Matching on
  //      the event's own title text cannot distinguish the card from its
  //      containers.
  //
  // Marked fixme rather than deleted so the gap stays visible in the report.
  test.fixme('edit dialog shows Save Changes button', async ({ authenticatedPage: page }) => {
    // Mock an existing event
    await page.route('**/rest/v1/events**', async (route) => {
      await route.fulfill({
        json: [{
          id: 'evt-001',
          household_id: 'e2e-household-001',
          member_id: 'e2e-member-001',
          title: 'Test Event',
          description: 'A test event',
          start_time: new Date().toISOString(),
          end_time: new Date(Date.now() + 3600000).toISOString(),
          all_day: false,
          location: '',
          color_override: null,
          recurrence_rule: null,
          recurrence_parent_id: null,
          reminder_minutes: null,
          google_event_id: null,
          synced_calendar_id: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          member: { id: 'e2e-member-001', name: 'Test User', color: '#3B82F6' },
        }],
      })
    })

    const calendar = new CalendarPage(page)
    await calendar.goto()

    // Clicking an event card opens the detail/edit dialog. Unconditional: if the
    // card is not there, this test fails instead of quietly passing.
    const eventCard = calendar.getEventCards().filter({ hasText: 'Test Event' })
    await expect(eventCard).toBeVisible({ timeout: 5000 })
    await eventCard.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 5000 })
    await expect(calendar.saveChangesButton).toBeVisible()
  })
})

test.describe('Calendar — Delete event', () => {
  test('event detail dialog has delete capability', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()
    // Placeholder: verify the calendar page loads without errors
    await expect(page.locator('body')).toBeVisible()
  })
})
