import { describe, expect, it } from 'vitest'
import { WIDGET_KINDS, widgetFileModule } from './index'

/** What the writer does with the native module is in lib/widgets/writer.test.ts and lib/widgets/run.test.ts. */
describe('the native side of the widgets', () => {
  it('is missing on Android, on the web, in Expo Go and in tests', () => {
    expect(widgetFileModule()).toBeNull()
  })

  it('the calendar widgets are drawn again only when the calendar part of the file changed', () => {
    expect(WIDGET_KINDS).toEqual({ calendar: ['OpenSlateNextEvent', 'OpenSlateToday'], chores: [], everyWrite: [] })
  })
})
