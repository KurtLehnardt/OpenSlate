import type { Page, Locator } from '@playwright/test'
import { TESTID } from '../selectors'

export type CalendarViewType = 'day' | 'week' | 'month' | 'schedule'

export class CalendarPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get prevButton() { return this.page.getByRole('button', { name: 'Previous' }) }
  get nextButton() { return this.page.getByRole('button', { name: 'Next', exact: true }) }
  get todayButton() { return this.page.getByRole('button', { name: 'Today' }) }
  get newEventButton() { return this.page.getByRole('button', { name: /New Event/ }) }
  // TODO(testid): needs data-testid="calendar-new-event-fab" (TESTID.calendarNewEventFab)
  // on the FAB in src/components/calendar/calendar-view.tsx. Below `lg` the
  // "New Event" label span is display:none, leaving an icon-only button with no
  // accessible name, and `.fixed` also matches the mobile bottom nav (which
  // contains the "More" button), so document order is the only discriminator today.
  get newEventFAB() { return this.page.locator('.fixed button').first() }

  // Event form dialog locators
  get eventTitleInput() { return this.page.getByLabel('Title') }
  get eventDescriptionInput() { return this.page.getByLabel('Description') }
  get startDateInput() { return this.page.getByLabel('Start date') }
  get endDateInput() { return this.page.getByLabel('End date') }
  get eventLocationInput() { return this.page.getByLabel('Location') }
  // TODO(testid): needs data-testid="event-all-day-toggle" (TESTID.eventAllDayToggle)
  // in src/components/calendar/event-form.tsx. The switch is a bare
  // <button role="switch"> whose <Label> is not associated with it, so it has no
  // accessible name, and the same dialog renders a second unnamed switch for
  // "Custom color". Scoping to the dialog at least bounds the ambiguity.
  get allDayToggle() { return this.page.getByRole('dialog').getByRole('switch').first() }
  get createEventButton() { return this.page.getByRole('button', { name: 'Create Event' }) }
  get saveChangesButton() { return this.page.getByRole('button', { name: 'Save Changes' }) }
  get dialogTitle() { return this.page.getByRole('heading', { name: /New Event|Edit Event/ }) }
  get errorMessage() { return this.page.locator('.text-destructive') }

  // --- Actions ---
  async goto() {
    await this.page.goto('/calendar')
  }

  /**
   * The view toggle renders both labels at once — <span class="hidden sm:inline">Day</span>
   * and <span class="sm:hidden">D</span> — and hides one with CSS. Accessible-name
   * matching ignores the display:none span, so exactly one of the two branches
   * below resolves at any viewport and the union stays strict-mode-safe.
   *
   * This must not be written as `button:has-text("D")`: Playwright's text engine
   * reads textContent including display:none nodes, so that selector also matches
   * "Today" (and "S" matches the "Test User" member chip), which is why this used
   * to need .first() and silently asserted against the wrong button.
   */
  viewButton(view: CalendarViewType): Locator {
    const labels: Record<CalendarViewType, string> = {
      day: 'Day',
      week: 'Week',
      month: 'Month',
      schedule: 'Schedule',
    }
    const shortLabels: Record<CalendarViewType, string> = {
      day: 'D',
      week: 'W',
      month: 'M',
      schedule: 'S',
    }
    return this.page.getByRole('button', { name: labels[view], exact: true })
      .or(this.page.getByRole('button', { name: shortLabels[view], exact: true }))
  }

  async switchView(view: CalendarViewType) {
    await this.viewButton(view).click()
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
    // The "New Event" button is a fixed FAB that shows its text label only on
    // desktop; below `lg` it degrades to the unnamed icon-only FAB.
    const btn = this.newEventButton.or(this.newEventFAB)
    await btn.waitFor({ state: 'visible', timeout: 10000 })
    await btn.click()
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

  // TODO(testid): needs data-testid="event-card" (TESTID.eventCard) on the event
  // cards in src/components/calendar/{day,week,month,schedule}-view.tsx. The
  // attribute does not exist yet, so this locator matches nothing today — that is
  // deliberate: the previous `[data-event-id], .event-card, [class*="event"]`
  // guess matched nothing either, but looked as though it did.
  getEventCards(): Locator {
    return this.page.getByTestId(TESTID.eventCard)
  }
}
