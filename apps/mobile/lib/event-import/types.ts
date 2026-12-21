/** One event the parser found in a piece of text, before the person has checked it. */
export interface ImportCandidate {
  title: string
  /** Start date, YYYY-MM-DD. */
  date: string
  /** Last day (inclusive) of a multi-day all-day event, or null. */
  endDate: string | null
  /** HH:mm (24 hour), or null for an all-day event. */
  startTime: string | null
  endTime: string | null
  allDay: boolean
  location: string | null
  /** The line the event was read from, for the review screen and for tests. */
  source: string
  /** Things the person should look at, such as an assumed year. */
  warnings: string[]
}

export interface SkippedLine {
  line: string
  reason: string
}

export interface ParseResult {
  candidates: ImportCandidate[]
  /** Lines that had a date or a time but were not turned into an event, with the reason. */
  skipped: SkippedLine[]
  /** Things the person should know about the input as a whole, such as text that was cut off. */
  notes: string[]
}
