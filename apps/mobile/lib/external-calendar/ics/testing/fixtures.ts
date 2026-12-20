/** Loads the synthetic .ics fixtures (no real people or addresses). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join(import.meta.dirname, 'fixtures')

export const fixture = (name: string): string => readFileSync(join(DIR, name), 'utf8')
export const GOOGLE = (): string => fixture('google-style.ics')
export const ICLOUD = (): string => fixture('icloud-style.ics')
export const OUTLOOK = (): string => fixture('outlook-style.ics')

/** The same text with every line ending as CRLF, or as LF. */
export const asCrlf = (text: string): string => text.replace(/\r?\n/g, '\r\n')
export const asLf = (text: string): string => text.replace(/\r\n/g, '\n')

/** A minimal calendar around some VEVENT lines, for the small edge-case tests. */
export const calendar = (...events: string[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e.trim().split('\n'), 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n')
