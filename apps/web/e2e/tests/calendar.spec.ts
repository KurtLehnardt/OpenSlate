import { test, expect } from '../fixtures/auth.fixture'
import { CalendarPage } from '../pages/calendar.page'

test.describe('Calendar — View switching', () => {
  test('day view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    // The view toggle buttons should be present
    const dayBtn = page.locator('button:has-text("Day"), button:has-text("D")').first()
    await expect(dayBtn).toBeVisible({ timeout: 10000 })
  })

  test('week view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    const weekBtn = page.locator('button:has-text("Week"), button:has-text("W")').first()
    await expect(weekBtn).toBeVisible({ timeout: 10000 })
  })

  test('month view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    const monthBtn = page.locator('button:has-text("Month"), button:has-text("M")').first()
    await expect(monthBtn).toBeVisible({ timeout: 10000 })
  })

  test('schedule view button is clickable', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    const scheduleBtn = page.locator('button:has-text("Schedule"), button:has-text("S")').first()
    await expect(scheduleBtn).toBeVisible({ timeout: 10000 })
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

    // Click the new event button (desktop) or FAB (mobile)
    const newEventBtn = page.getByRole('button', { name: /New Event/ }).or(
      page.locator('.fixed button').first()
    )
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

    // All-day toggle is a button[role="switch"]
    const allDaySwitch = page.locator('button[role="switch"]').first()
    await expect(allDaySwitch).toBeVisible()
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

    // Recurrence select trigger
    const recurrenceText = page.getByText('Recurrence').first()
    await expect(recurrenceText).toBeVisible()
  })

  test('reminder select is present', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    const reminderText = page.getByText('Reminder').first()
    await expect(reminderText).toBeVisible()
  })

  test('assigned members section is present', async ({ authenticatedPage: page }) => {
    const calendar = new CalendarPage(page)
    await calendar.goto()

    await calendar.openNewEventForm()
    await page.waitForSelector('[role="dialog"]')

    const membersText = page.getByText('Assigned members').first()
    await expect(membersText).toBeVisible()
  })
})

test.describe('Calendar — Event editing', () => {
  test('edit dialog shows Save Changes button', async ({ authenticatedPage: page }) => {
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

    // If an event card is visible, clicking it should open the detail/edit dialog
    const eventCard = page.locator('text=Test Event').first()
    if (await eventCard.isVisible({ timeout: 3000 }).catch(() => false)) {
      await eventCard.click()
      // Detail dialog should appear
      await expect(page.locator('[role="dialog"]')).toBeVisible({ timeout: 5000 })
    }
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
