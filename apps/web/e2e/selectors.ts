/**
 * Canonical `data-testid` values for the OpenSlate web app.
 *
 * IMPORTANT: none of these attributes exist in the components yet. The app
 * currently ships zero `data-testid` attributes, so the E2E suite falls back to
 * positional selectors (`.first()` / `.last()`) and structural CSS for the
 * handful of elements that have no stable user-facing handle — no accessible
 * name, no unique text, and several identical siblings in the DOM.
 *
 * Every such fallback in `e2e/` is marked with a `// TODO(testid): ...` comment
 * naming the entry below that would replace it. Once the attributes land in the
 * components, swapping those call sites to `page.getByTestId(TESTID.x)` is a
 * mechanical, one-file-per-call-site change and this module becomes the single
 * source of truth for the strings.
 *
 * Do not add speculative entries. Each key here corresponds to a concrete
 * selector in the suite that cannot be expressed with `getByRole` / `getByLabel`
 * / `getByText` today.
 */
export const TESTID = {
  /**
   * An event card rendered inside any calendar view (day / week / month /
   * schedule). Today the suite has to match on the event's own title text,
   * which cannot distinguish the card from its container or from the same
   * title appearing elsewhere.
   * Target: src/components/calendar/{day,week,month,schedule}-view.tsx
   */
  eventCard: 'event-card',

  /**
   * The "All day" toggle in the new/edit event dialog. It is a bare
   * `<button role="switch">` whose `<Label>` is not associated with it, so it
   * has no accessible name, and the same dialog renders a second unnamed
   * switch for "Custom color".
   * Target: src/components/calendar/event-form.tsx
   */
  eventAllDayToggle: 'event-all-day-toggle',

  /**
   * The floating "New Event" action. On desktop its label text is visible, but
   * below `lg` the label span is `display:none`, leaving an icon-only button
   * with no accessible name — hence the `.fixed button` structural fallback.
   * Target: src/components/calendar/calendar-view.tsx
   */
  calendarNewEventFab: 'calendar-new-event-fab',

  /**
   * A single meal slot in the meals grid / day cards. There are 28 of them per
   * week and none carry a distinguishing role, name, or attribute.
   * Target: src/components/meals/meal-cell.tsx
   */
  mealCell: 'meal-cell',

  /** Previous-week chevron on the meals page (icon-only, no aria-label). */
  mealsPrevWeek: 'meals-prev-week',

  /** Next-week chevron on the meals page (icon-only, no aria-label). */
  mealsNextWeek: 'meals-next-week',

  /**
   * The dashed drop target on the import page. It is a plain `<div>` with a
   * hidden `<input type="file">` sibling, so the suite currently matches on
   * Tailwind class fragments.
   * Target: src/components/import/upload-zone.tsx
   */
  importUploadZone: 'import-upload-zone',

  /**
   * A single list row in the lists sidebar. Currently matched with
   * `div:has-text("<name>")`, which also matches every ancestor div.
   * Target: src/components/lists/lists-view.tsx
   */
  listCard: 'list-card',

  /**
   * A single item row inside the selected list, and the checkbox within it.
   * Target: src/components/lists/list-items.tsx
   */
  listItem: 'list-item',
  listItemCheckbox: 'list-item-checkbox',

  /**
   * A single task row, and the completion checkbox within it.
   * Target: src/components/tasks/tasks-view.tsx
   */
  taskCard: 'task-card',
  taskCheckbox: 'task-checkbox',
} as const

export type TestId = (typeof TESTID)[keyof typeof TESTID]
