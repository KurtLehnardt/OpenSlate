import { describe, expect, it } from 'vitest'
import { TEST_WIDGET, WIDGET_KINDS, widgetFileModule } from './index'

/** What the writer does with the native module is in lib/widgets/writer.test.ts and lib/widgets/run.test.ts. */
describe('the native side of the widgets', () => {
  it('is missing on Android, on the web, in Expo Go and in tests', () => {
    expect(widgetFileModule()).toBeNull()
  })

  it('the test widget shows the time of each write, whatever part of the file is new', () => {
    expect(WIDGET_KINDS.everyWrite).toEqual([TEST_WIDGET])
  })
})
