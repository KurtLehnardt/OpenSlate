/**
 * Small pure helpers for what the event form shows and saves, kept out of the
 * component so they can be tested.
 */

/**
 * The text to save for a field. When the person did not change it (the
 * trimmed text equals the original trimmed text) the original string is sent
 * back as it was, so whitespace and structure the form cannot show are not
 * rewritten. Otherwise the trimmed text, or undefined when it is empty.
 */
export function textToSave(current: string, original: string | null | undefined): string | undefined {
  if (original != null && current.trim() === original.trim()) return original === '' ? undefined : original
  return current.trim() || undefined
}

/**
 * The time the form starts with. A new event is rounded to five minutes; an
 * event being edited keeps its own minute, so editing the title never moves it.
 */
export function initialFormTime(time: string, keepExact: boolean, round: (t: string) => string): string {
  return keepExact ? time : round(time)
}
