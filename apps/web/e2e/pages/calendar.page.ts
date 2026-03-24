import type { Page, Locator } from '@playwright/test'

export type CalendarViewType = 'day' | 'week' | 'month' | 'schedule'

export class CalendarPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get prevButton() { return this.page.getByRole('button', { name: 'Previous' }) }
  get nextButton() { return this.page.getByRole('button', { name: 'Next', exact: true }).first() }
  get todayButton() { return this.page.getByRole('button', { name: 'Today' }) }
  get newEventButton() { return this.page.getByRole('button', { name: /New Event/ }) }
  get newEventFAB() { return this.page.locator('.fixed button').first() }

  // Event form dialog locators
  get eventTitleInput() { return this.page.getByLabel('Title') }
  get eventDescriptionInput() { return this.page.getByLabel('Description') }
  get startDateInput() { return this.page.getByLabel('Start date') }
  get endDateInput() { return this.page.getByLabel('End date') }
  get eventLocationInput() { return this.page.getByLabel('Location') }
  get allDayToggle() { return this.page.getByRole('switch', { name: /All day/i }).or(this.page.locator('button[role="switch"]').first()) }
  get createEventButton() { return this.page.getByRole('button', { name: 'Create Event' }) }
  get saveChangesButton() { return this.page.getByRole('button', { name: 'Save Changes' }) }
  get dialogTitle() { return this.page.getByRole('heading', { name: /New Event|Edit Event/ }) }
  get errorMessage() { return this.page.locator('.text-destructive') }

  // --- Actions ---
  async goto() {
    await this.page.goto('/calendar')
  }

  viewButton(view: CalendarViewType): Locator {
    const labels: Record<CalendarViewType, string> = {
      day: 'Day',
      week: 'Week',
      month: 'Month',
      schedule: 'Schedule',
    }
    return this.page.getByRole('button', { name: labels[view], exact: true })
      .or(this.page.locator(`button:has-text("${labels[view]}")`))
  }

  async switchView(view: CalendarViewType) {
    // The view toggle buttons show short labels on mobile (D/W/M/S) and full on desktop
    const label = { day: 'Day', week: 'Week', month: 'Month', schedule: 'Schedule' }[view]
    const shortLabel = { day: 'D', week: 'W', month: 'M', schedule: 'S' }[view]
    // Try the full label first, then the short label
    const btn = this.page.locator(`button:has-text("${label}"), button:has-text("${shortLabel}")`).first()
    await btn.click()
  }

  async navigateForward() {
    await this.nextButton.click()
  }

  async navigateBack() {
    await this.prevButton.click()
  }

  async goToToday() {
    await this.todayButton.click()
  }

  async openNewEventForm() {
    // The "New Event" button is a fixed FAB that shows text on desktop
    const btn = this.page.getByRole('button', { name: /New Event/ })
      .or(this.page.locator('.fixed button').first())
    await btn.first().waitFor({ state: 'visible', timeout: 10000 })
    await btn.first().click()
    // Wait for the dialog to appear
    await this.page.waitForSelector('[role="dialog"]', { timeout: 10000 })
  }

  async createEvent(title: string, options?: {
    description?: string
    location?: string
    allDay?: boolean
    startDate?: string
    endDate?: string
  }) {
    await this.openNewEventForm()
    await this.page.waitForSelector('[role="dialog"]')
    await this.eventTitleInput.fill(title)
    if (options?.description) {
      await this.eventDescriptionInput.fill(options.description)
    }
    if (options?.location) {
      await this.eventLocationInput.fill(options.location)
    }
    if (options?.allDay) {
      await this.allDayToggle.click()
    }
    if (options?.startDate) {
      await this.startDateInput.fill(options.startDate)
    }
    if (options?.endDate) {
      await this.endDateInput.fill(options.endDate)
    }
    await this.createEventButton.click()
  }

  getEventCards(): Locator {
    // Event cards in the calendar views
    return this.page.locator('[data-event-id], .event-card, [class*="event"]')
  }
}
