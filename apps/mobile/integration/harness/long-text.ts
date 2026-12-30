/** The long text fields (components/ui/LongTextField): a preview on the page, typed into through its editor. */
import type { App } from './app'
import type { Matcher } from './screen'

/** Tap the preview, replace the whole text in the editor and tap Save. */
export async function typeLong(app: App, label: string, text: string): Promise<void> {
  await app.press(label)
  await app.type(label, text)
  await app.press('Save')
}

/** The text a field holds, as VoiceOver reads it from the preview. */
export const longText = (app: App, label: Matcher): string => app.screen.getByLabel(label).getAttribute('data-value') ?? ''
