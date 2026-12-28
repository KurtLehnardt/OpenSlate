/**
 * The texts for App Store Connect fit their fields, and the counts written next to them are right. The limits are
 * Apple's: https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const store = join(import.meta.dirname, '..', 'store')
const listing = readFileSync(join(store, 'app-store-listing.md'), 'utf8')
const notes = readFileSync(join(store, 'review-notes.md'), 'utf8')

/** The first fenced block after a heading, without the fence. */
function block(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}`)
  expect(start, heading).toBeGreaterThan(-1)
  return text.slice(start).split('```')[1].replace(/^\n|\n$/g, '')
}
/** The number in the "Used" column, and the value when the table holds it. */
function row(field: string): { used: number; value: string } {
  const cells = (listing.split('\n').find((l) => l.startsWith(`| ${field} |`)) ?? '').split('|').map((c) => c.trim())
  return { used: Number(cells[3]?.replace(/[*,]/g, '')), value: cells[4]?.replace(/`/g, '') ?? '' }
}
const chars = (text: string) => [...text].length

describe('the App Store texts', () => {
  it.each([
    ['App Name', 30, () => row('App Name').value],
    ['Subtitle', 30, () => row('Subtitle').value],
    ['Promotional Text', 170, () => block(listing, '### Promotional Text')],
    ['Description', 4000, () => block(listing, '### Description')],
    ["What's New", 4000, () => block(listing, "### What's New")],
  ] as const)('%s fits, and its count is right', (field, limit, text) => {
    expect(chars(text())).toBeGreaterThan(1)
    expect(chars(text())).toBeLessThanOrEqual(limit)
    expect(row(field).used).toBe(chars(text()))
  })

  it('the keywords fit in 100 bytes, without spaces, repeats or words of the name and subtitle', () => {
    const keywords = block(listing, '### Keywords')
    expect(Buffer.byteLength(keywords)).toBeLessThanOrEqual(100)
    expect(row('Keywords').used).toBe(Buffer.byteLength(keywords))
    const words = keywords.split(',')
    expect(keywords).not.toMatch(/\s/)
    expect(new Set(words).size).toBe(words.length)
    const shown: string[] = `${row('App Name').value} ${row('Subtitle').value}`.toLowerCase().match(/[a-z]+/g) ?? []
    expect(words.filter((w) => shown.includes(w))).toEqual([])
  })

  it('the review notes fit, and hold no contact details', () => {
    const text = block(notes, '## Notes (paste this)')
    expect(chars(text)).toBeLessThanOrEqual(4000)
    expect(text).not.toMatch(/[\w.]+@[\w.]+|\+?\d[\d ()-]{8,}\d/)
  })

  it('describe the optional features as optional', () => {
    const description = block(listing, '### Description')
    for (const heading of ['SHARE THE HOUSEHOLD (OPTIONAL)', 'WEATHER (OPTIONAL, OFF BY DEFAULT)', 'LABS (OPTIONAL, OFF BY DEFAULT)']) expect(description).toContain(heading)
  })
})
