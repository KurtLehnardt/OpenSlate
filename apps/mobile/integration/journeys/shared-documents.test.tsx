/**
 * Calendar files, PDFs, texts and pictures with events that were shared to OpenSlate from another app (issue #185,
 * docs/specs/share-extension.md, section 3.5): each opens in the import that fits it, the switch hands it to the other one,
 * and the AI service gets nothing without the taps that it always needs.
 */
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeItems, type FakeItems } from '../../lib/share/testing/fake-items'
import { withDeviceCalendar } from '../dataflow/fixture'
import type { App } from '../harness/app'
import { fakeFs } from '../harness/files'
import { longText, typeLong } from '../harness/long-text'
import type { AppStateName } from '../harness/world'
import { answerOf, consent, KEY, launch, pinIfAsked, type Fake } from './ai-settings-kit'

const EVENTS = 'Text to read for events'
const NO_EVENTS = 'No events were found. Each one needs a date, and a time or a title on the same line.'
const NEEDS_AI = 'No events were found. Finding chores and list items needs AI, which a parent can set up in Settings.'
const SCHEDULE = 'Dear families,\n\nDec 12 Winter concert 6:00 PM\nDec 18 Class party 2:00 PM\n\nThank you'
const SOUP = 'Tomato soup\nIngredients\n2 lb tomatoes\n1 onion, chopped\nInstructions\n1. Soften the onion.\n2. Add the tomatoes.'

const pdf = { kind: 'file', type: 'application/pdf' }
const calendar = { kind: 'file', type: 'text/calendar' }
const picture = { kind: 'file', type: 'image/jpeg' }
const text = (value: string) => ({ kind: 'text', text: value })
const textFile = (value: string) => ({ kind: 'text', text: value, from: 'file' })

const ics = (...events: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Example//EN', ...events.flatMap((e, i) => ['BEGIN:VEVENT', `UID:${i}@example.com`, 'DTSTAMP:20261101T000000Z', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n')
const CONCERT = ['SUMMARY:Winter concert', 'DTSTART;TZID=America/New_York:20261212T180000', 'DTEND;TZID=America/New_York:20261212T193000', 'LOCATION:Gym']

type Pdf = { pageCount: number; pages: string[] } | Error
type Over = NonNullable<Parameters<typeof launch>[0]>
let fake: Fake | null = null
afterEach(async () => {
  // The calendar behind finishes what it does when it is left idle.
  await fake?.app.advance(20_000)
  fake = null
  vi.unstubAllEnvs()
})

/** The app with the Share extension. `file`: what is in a calendar file. `read`: what the device reads in a PDF or a picture. */
async function open({ file = '', size, pdfText = { pageCount: 1, pages: [SCHEDULE] }, seen = SCHEDULE, ...over }: Over & { file?: string; size?: number; pdfText?: Pdf; seen?: string } = {}) {
  const items = fakeItems()
  const reads: string[] = []
  items.onTake = (name, folder) => {
    for (const [i, part] of (JSON.parse(stored.get(name)!) as { parts: { kind: string; type?: string }[] }).parts.entries()) {
      if (part.kind !== 'file') continue
      const uri = `${folder}${i + 1}.${part.type === 'text/calendar' ? 'ics' : part.type === 'application/pdf' ? 'pdf' : 'jpg'}`
      fakeFs().files.set(uri, size ?? 1000)
      if (part.type === 'text/calendar') fakeFs().texts.set(uri, file)
    }
  }
  const stored = new Map<string, string>()
  const add = items.add
  items.add = (n, ...parts) => {
    const name = add(n, ...parts)
    stored.set(name, items.items.get(name)!)
    return name
  }
  fake = await launch({
    sharedItems: items.module,
    textRecognition: {
      recognizeAsync: async (uri: string) => {
        if (!fakeFs().files.has(uri)) throw new Error('no such file')
        reads.push(uri)
        return { width: 3000, height: 4000, blocks: seen.split('\n').map((line, i) => ({ text: line, x: 0.1, y: 0.1 + i * 0.03, width: 0.8, height: 0.02 })) }
      },
      extractPdfTextAsync: async (uri: string) => {
        if (!fakeFs().files.has(uri)) throw new Error('no such file')
        reads.push(uri)
        if (pdfText instanceof Error) throw pdfText
        return pdfText
      },
    },
    ...over,
  })
  return { app: fake.app, items, reads }
}
async function appState(app: App, state: AppStateName) {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
/** The person shares something in another app and comes back, and the import goes on by itself. */
async function share(app: App, items: FakeItems, n: number, ...parts: unknown[]) {
  await appState(app, 'background')
  items.add(n, ...parts)
  await appState(app, 'active')
  await settle(app)
}
const settle = (app: App) => app.advance(1_500)
const at = (app: App) => app.route().pathname
const has = (app: App, label: string | RegExp) => app.screen.queryByLabel(label) !== null
const left = () => [...fakeFs().files.keys()].filter((f) => f.includes('shared-items'))
const events = (app: App) => app.db.all<{ title: string; start_time: string }>('SELECT title, start_time FROM events ORDER BY start_time')
const BOTH = [
  { title: 'Winter concert', start_time: '2026-12-12T18:00:00' },
  { title: 'Class party', start_time: '2026-12-18T14:00:00' },
]

describe('a calendar file', () => {
  it('opens as a review without a tap and without AI, and only Add saves it, until Undo', async () => {
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
    const { app, items } = await open({ file: ics(CONCERT, ['SUMMARY:Chess club', 'DTSTART;TZID=America/New_York:20261208T160000', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;BYDAY=TU', 'EXDATE;TZID=America/New_York:20261229T160000']) })
    await share(app, items, 1, calendar)
    expect(at(app)).toBe('/event/import')
    expect(app.screen.text()).toContain('2 events found')
    expect(app.screen.text()).toMatch(/Every week on Tue.*without 1 day/)
    expect([events(app), left(), items.items.size]).toEqual([[], [], 0])
    // There is no text to go back to, and a calendar is no recipe.
    expect([has(app, 'Back to the text'), has(app, 'Recipe')]).toEqual([false, false])
    await app.press('Add 2 events')
    await settle(app)
    expect(app.db.all('SELECT title, start_time, end_time, location, exdates FROM events ORDER BY start_time')).toEqual([
      { title: 'Chess club', start_time: '2026-12-08T16:00:00', end_time: '2026-12-08T17:00:00', location: null, exdates: '["2026-12-29T16:00:00"]' },
      { title: 'Winter concert', start_time: '2026-12-12T18:00:00', end_time: '2026-12-12T19:30:00', location: 'Gym', exdates: '[]' },
    ])
    await app.press('Undo: remove the 2 events just added')
    await settle(app)
    expect(events(app)).toEqual([])
  })

  it('that comes as text is the same', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(ics(CONCERT)))
    expect(app.screen.text()).toContain('1 event found')
  })

  it('that was imported already is not ticked', async () => {
    const { app, items } = await open({ file: ics(CONCERT) })
    await share(app, items, 1, calendar)
    await app.press('Add 1 event')
    await settle(app)
    await app.press('Done')
    await share(app, items, 2, calendar)
    expect(app.screen.text()).toContain('Already on your calendar')
    expect(app.screen.getByLabel(/^Add/).getAttribute('aria-disabled')).toBe('true')
    expect(events(app)).toEqual([BOTH[0]])
  })

  const CHESS = ['SUMMARY:Chess club', 'DTSTART;TZID=America/New_York:20261208T160000', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY']

  it('whose first day is left out is known when it is shared again', async () => {
    const { app, items } = await open({ file: ics([...CHESS, 'EXDATE;TZID=America/New_York:20261208T160000']) })
    await share(app, items, 1, calendar)
    await app.press('Add 1 event')
    await settle(app)
    await app.press('Done')
    await share(app, items, 2, calendar)
    expect(app.screen.text()).toContain('Already on your calendar')
    expect(app.screen.getByLabel(/^Add/).getAttribute('aria-disabled')).toBe('true')
    expect(events(app)).toEqual([{ title: 'Chess club', start_time: '2026-12-15T16:00:00' }])
  })

  const WITHOUT_A_DAY = ics([...CHESS, 'EXDATE;TZID=America/New_York:20261222T160000'])

  it('keeps the days that it leaves out when the event was changed in the form', async () => {
    const { app, items } = await open({ file: WITHOUT_A_DAY })
    await share(app, items, 1, calendar)
    await app.press('Edit details of Chess club')
    await app.type('Event title', 'Chess')
    await app.press('Save event')
    await settle(app)
    await app.press('Add 1 event')
    await settle(app)
    expect(app.db.all('SELECT title, exdates FROM events')).toEqual([{ title: 'Chess', exdates: '["2026-12-22T16:00:00"]' }])
  })

  it('with a series that leaves out days does not go to a calendar of the device, which would show them', async () => {
    const { app, items } = await open({ file: WITHOUT_A_DAY, kv: { 'calendar.device.selected': '["ek-work"]', 'calendar.device.target': 'ek-work' } })
    withDeviceCalendar(app.natives)
    await share(app, items, 1, calendar)
    expect(app.screen.getByLabel('Work, iCloud').getAttribute('aria-selected')).toBe('true')
    await app.press('Add 1 event')
    await settle(app)
    expect(app.screen.text()).toContain('1 could not be added: Chess club (It leaves out some days, which only the OpenSlate calendar can do.)')
    expect([app.natives.calendar.events.filter((e) => e.title === 'Chess club'), events(app)]).toEqual([[], []])
  })

  it('says that it reads before it reads', async () => {
    const { app, items } = await open({ file: ics(CONCERT) })
    await appState(app, 'background')
    items.add(1, calendar)
    await appState(app, 'active')
    const seen: string[] = []
    for (let i = 0; i < 60 && !app.screen.text().includes('1 event found'); i++) {
      seen.push(app.screen.text().includes('Reading...') ? 'reading' : 'nothing')
      await app.advance(25)
    }
    expect(app.screen.text()).toContain('1 event found')
    expect(seen.at(-1)).toBe('reading')
  })

  it('with thousands of events shows the next ones and says so', async () => {
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + (i % 700))).toISOString().slice(0, 10).replace(/-/g, '')
    const { app, items } = await open({ file: ics(...Array.from({ length: 5000 }, (_, i) => [`SUMMARY:Lesson ${i}`, `DTSTART:${day(i)}T150000`])) })
    await share(app, items, 1, calendar)
    expect(app.screen.text()).toContain('This file has 5,000 events. The next 200 are shown, 4,800 are not.')
    expect(app.screen.text()).toContain('200 events found')
  })

  it('with an unknown time zone asks to check the time', async () => {
    const { app, items } = await open({ file: ics(['SUMMARY:Game', 'DTSTART;TZID=Nowhere/Land:20261212T100000']) })
    await share(app, items, 1, calendar)
    expect(app.screen.text()).toContain('Check the time. The file names a time zone that OpenSlate does not know.')
  })

  it.each([
    ['is no calendar', '<html></html>', 1000, 'This is not a calendar file.'],
    ['has no events', ics(), 1000, 'There are no events in this calendar file.'],
    ['is too large', ics(CONCERT), 50 * 1024 * 1024, 'This calendar file could not be read.'],
  ])('that %s: one sentence, and the next item can come', async (_, file, size, sentence) => {
    const { app, items } = await open({ file, size })
    await share(app, items, 1, calendar)
    expect([at(app), left()]).toEqual(['/event/import', []])
    expect(app.screen.text()).toContain(sentence)
    await share(app, items, 2, text(SCHEDULE))
    expect(app.screen.text()).toContain('2 events found')
    expect(app.screen.text()).not.toContain(sentence)
    expect(has(app, 'Back to the text')).toBe(true)
  })
})

describe('a PDF', () => {
  it('is read on the device, with the text beside it, and its file is gone', async () => {
    const { app, items, reads } = await open({ pdfText: { pageCount: 40, pages: ['Dec 18 Class party 2:00 PM'] } })
    await share(app, items, 1, pdf, text('Dec 12 Winter concert 6:00 PM\nSee the plan'))
    expect(at(app)).toBe('/event/import')
    expect(app.screen.text()).toContain('2 events found')
    expect(app.screen.text()).toContain('Only the first 1 of 40 pages were read.')
    expect([reads.length, left(), events(app)]).toEqual([1, [], []])
    await app.press('Add 2 events')
    await settle(app)
    expect(events(app)).toEqual(BOTH)
  })

  it.each<[string, Pdf, number, string]>([
    ['a scan', { pageCount: 1, pages: [''] }, 1000, 'which usually means it is a scan'],
    ['protected', new Error('The PDF is password protected.'), 1000, 'That PDF is password protected.'],
    ['broken', new Error('Could not open the PDF.'), 1000, 'Could not read that PDF.'],
    ['huge', { pageCount: 1, pages: [SCHEDULE] }, 21 * 1024 * 1024, 'That PDF is too large to read here (over 20 MB).'],
  ])('that is %s: one sentence, and the text beside it stays', async (_, pdfText, size, sentence) => {
    const { app, items } = await open({ pdfText, size })
    await share(app, items, 1, pdf, text('The plan for the winter'))
    expect([at(app), left()]).toEqual(['/event/import', []])
    expect(app.screen.text()).toContain(sentence)
    expect(longText(app, EVENTS)).toBe('The plan for the winter')
  })
})

describe('a text', () => {
  it('with dates opens the event import, and one with ingredients the recipe import', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SCHEDULE))
    expect([at(app), app.screen.text().includes('2 events found')]).toEqual(['/event/import', true])
    await app.press('Add 2 events')
    await settle(app)
    await app.press('Done')
    expect(events(app)).toEqual(BOTH)
    await share(app, items, 2, text(`${SOUP}\nDec 12 Winter concert 6:00 PM`))
    expect(at(app)).toBe('/recipe/new')
  })

  it.each([
    ['AI is not set up', 'on', NEEDS_AI],
    ['this build has no AI', 'off', NO_EVENTS],
  ])('file without a date stays on the screen with one sentence when %s', async (_, setting, sentence) => {
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', setting)
    const { app, items } = await open()
    await share(app, items, 1, textFile('Bring a water bottle\nReturn the form'))
    expect(at(app)).toBe('/event/import')
    expect(app.screen.text()).toContain(sentence)
    expect(longText(app, EVENTS)).toBe('Bring a water bottle\nReturn the form')
    expect(has(app, 'Recipe')).toBe(true)
  })
})

describe('the switch', () => {
  it('takes a text from the events to the recipe and back, with every correction, and nothing is imported twice', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SCHEDULE))
    await app.press('Back to the text')
    await typeLong(app, EVENTS, `${SCHEDULE}\nDec 20 Game 9:00 AM`)
    await app.press('Recipe')
    await settle(app)
    // The recipe import goes on to its review, which leads back.
    expect(at(app)).toBe('/recipe/new')
    await app.press('Not a recipe? Look for events')
    await settle(app)
    expect([at(app), app.screen.text().includes('3 events found')]).toEqual(['/event/import', true])
    await app.press('Add 3 events')
    await settle(app)
    await app.press('Done')
    await app.advance(30_000)
    expect([at(app), events(app).length, app.db.all('SELECT id FROM recipes'), items.items.size]).toEqual(['/calendar', 3, [], 0])
  })

  it('takes a text without a recipe to the events', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text('***'))
    await app.answerAlert(/^(OK)?$/)
    await app.press('Events & more')
    await settle(app)
    expect([at(app), longText(app, EVENTS)]).toEqual(['/event/import', '***'])
    expect(app.screen.text()).toContain(NEEDS_AI)
  })

  it('asks before it drops what was changed in the recipe', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SOUP))
    await app.type('Recipe title', 'My soup')
    await app.press('Not a recipe? Look for events')
    await app.answerAlert('Keep editing')
    expect(at(app)).toBe('/recipe/new')
    await app.press('Not a recipe? Look for events')
    await app.answerAlert('Discard')
    await settle(app)
    expect([at(app), longText(app, EVENTS)]).toEqual(['/event/import', SOUP])
  })

  it('asks before it drops what was corrected in the review of the events', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SCHEDULE))
    await app.type('Title of Winter concert', 'Concert, bring cookies')
    await app.press('Recipe')
    await app.answerAlert('Keep editing')
    await settle(app)
    expect([at(app), has(app, 'Title of Concert, bring cookies')]).toEqual(['/event/import', true])
    await app.press('Recipe')
    await app.answerAlert('Discard')
    await settle(app)
    expect(at(app)).toBe('/recipe/new')
  })

  it('the next shared item does not take the place of what somebody typed, on either side', async () => {
    const { app, items } = await open()
    await share(app, items, 1, text(SCHEDULE))
    await app.press('Back to the text')
    await typeLong(app, EVENTS, '12/14')
    await share(app, items, 2, text(SCHEDULE))
    expect([at(app), longText(app, EVENTS), items.items.size]).toEqual(['/event/import', '12/14', 1])

    await app.press('Recipe')
    await settle(app)
    await app.answerAlert(/^(OK)?$/)
    await settle(app)
    await share(app, items, 3, text(SCHEDULE))
    expect([at(app), longText(app, 'Recipe text to import'), items.items.size]).toEqual(['/recipe/import', '12/14', 2])
    // They come when the person has left the screen.
    await app.press('Back')
    await settle(app)
    await settle(app)
    expect([at(app), app.screen.text().includes('2 events found'), items.items.size]).toEqual(['/event/import', true, 1])
  })

  it('is not there when nothing was shared', async () => {
    const { app } = await open()
    await app.navigate('/event/import')
    expect(has(app, 'Recipe')).toBe(false)
    await app.navigate('/recipe/import')
    expect(has(app, 'Events & more')).toBe(false)
  })

  it('a link from outside that names moved content gets nothing', async () => {
    const { app } = await open()
    await app.openLink({ pathname: '/event/import', params: { shared: 'moved-1' } } as never)
    await settle(app)
    expect(longText(app, EVENTS)).toBe('')
  })
})

describe('pictures', () => {
  it('with events go on to the event import, are read once, and their files are gone', async () => {
    const { app, items, reads } = await open()
    await share(app, items, 1, picture)
    await settle(app)
    expect([at(app), app.screen.text().includes('2 events found')]).toEqual(['/event/import', true])
    expect([reads.length, left()]).toEqual([1, []])
    await app.press('Recipe')
    await settle(app)
    expect([at(app), reads.length]).toEqual(['/recipe/import-photo', 1])
    expect(longText(app, /^Recipe text/)).toContain('Winter concert')
    await app.press('Events & more')
    await settle(app)
    expect(app.screen.text()).toContain('2 events found')
    expect(reads).toHaveLength(1)
  })

  it('with a recipe stay, and the switch reads the pages that wait first', async () => {
    const { app, items, reads } = await open({ seen: SOUP })
    await share(app, items, 1, picture, picture)
    expect([at(app), reads]).toEqual(['/recipe/import-photo', []])
    await app.press('Events & more')
    await settle(app)
    expect([at(app), reads.length, left()]).toEqual(['/event/import', 2, []])
    expect(longText(app, EVENTS)).toContain('2 lb tomatoes')
  })

  it('that wait below a text that somebody typed: the switch keeps both', async () => {
    const { app, items } = await open({ seen: SOUP })
    await share(app, items, 1, picture, picture)
    await typeLong(app, 'Recipe text read from the photos', 'My own words')
    await app.press('Events & more')
    await settle(app)
    expect(longText(app, EVENTS)).toMatch(/^My own words\n\nTomato soup/)
  })
})

describe('pictures with events whose text somebody corrected', () => {
  it('do not go on by themselves when the last one is read', async () => {
    const pages = [SCHEDULE, '', 'Dec 20 Game 9:00 AM']
    const recognizeAsync = async () => ({ width: 3000, height: 4000, blocks: (pages.shift() ?? '').split('\n').filter(Boolean).map((line, i) => ({ text: line, x: 0.1, y: 0.1 + i * 0.03, width: 0.8, height: 0.02 })) })
    const { app, items } = await open({ textRecognition: { recognizeAsync } })
    await share(app, items, 1, picture, picture)
    await app.press('Read 2 pages')
    await settle(app)
    // One page could not be read, so the screen stays.
    expect([at(app), pages.length]).toEqual(['/recipe/import-photo', 1])
    await typeLong(app, 'Recipe text read from the photos', 'My own words')
    await app.press('Remove page 2')
    app.natives.pickers.photos.push(['next.jpg'])
    await app.press('Add another page from your library')
    await app.press('Read the page')
    await settle(app)
    expect([at(app), pages.length]).toEqual(['/recipe/import-photo', 0])
    expect(longText(app, /^Recipe text/)).toMatch(/^My own words\n+Dec 20 Game/)
  })
})

describe('with the AI service', () => {
  const both = () => consent({ documents: { version: 1, at: '2026-12-01T10:00:00.000Z' } })
  const requests = () => fake!.asked.filter((a) => a.url.includes('/v1/messages'))
  const ANSWER = { items: [{ type: 'task', title: 'Return the form', date: '', weekday: 'none', end_date: '', start_time: '', end_time: '', place: '' }] }

  it('a shared PDF, text and picture are sent only after the consent and the tap', async () => {
    const { app, items } = await open({ key: KEY, kv: consent() })
    fake!.reply = () => answerOf(ANSWER)
    await share(app, items, 1, pdf)
    await app.press('Back to the text')
    expect(requests()).toEqual([])
    await app.press('Read the text with Claude')
    await settle(app)
    expect(app.screen.has('Send documents to Anthropic?')).toBe(true)
    expect(requests()).toEqual([])
    await app.press('Agree')
    await settle(app)
    expect(app.screen.has('Send this text to Anthropic?')).toBe(true)
    expect(requests()).toEqual([])
    await app.press('Send text')
    await pinIfAsked(app)
    await settle(app)
    expect(requests()).toHaveLength(1)
    expect(app.screen.text()).toContain('1 chore found')
  })

  it('the switch asks before it drops an answer, which can have cost something', async () => {
    const { app, items } = await open({ key: KEY, kv: both() })
    fake!.reply = () => answerOf(ANSWER)
    await share(app, items, 1, textFile('Return the form'))
    await app.press('Read the text with Claude')
    await settle(app)
    await app.press('Send text')
    await pinIfAsked(app)
    await settle(app)
    await app.press('Recipe')
    await app.answerAlert('Keep editing')
    expect([at(app), app.screen.text().includes('1 chore found')]).toEqual(['/event/import', true])
    await app.press('Recipe')
    await app.answerAlert('Discard')
    await settle(app)
    expect(at(app)).not.toBe('/event/import')
    expect(requests()).toHaveLength(1)
  })

  it('a text without a date says what the app can do alone, and the button for the service is there', async () => {
    const { app, items } = await open({ key: KEY, kv: both() })
    await share(app, items, 1, textFile('Return the form'))
    expect(app.screen.text()).toContain(NO_EVENTS)
    expect(has(app, 'Read the text with Claude')).toBe(true)
    expect(fake!.asked).toEqual([])
  })

  it('a shared picture can be sent from the event import, and goes when the screen closes', async () => {
    const { app, items } = await open({ key: KEY, kv: both() })
    fake!.reply = () => answerOf(ANSWER)
    await share(app, items, 1, picture)
    await settle(app)
    expect([at(app), left().length, requests()]).toEqual(['/event/import', 1, []])
    await app.press('Back to the text')
    await app.press('Read a photo with Claude')
    await app.answerAlert('Shared photo')
    await settle(app)
    expect(app.screen.text()).toContain('Send this photo to Anthropic?')
    expect(requests()).toEqual([])
    await app.press('Send photo')
    await pinIfAsked(app)
    await settle(app)
    expect(requests()).toHaveLength(1)
    expect(app.screen.text()).toContain('1 chore found')
    await app.press('Tick all')
    await app.press('Add 1 item')
    await settle(app)
    await app.press('Done')
    await settle(app)
    expect(left()).toEqual([])
  })

  it('a shared picture goes when the app goes to the background', async () => {
    const { app, items } = await open({ key: KEY, kv: both() })
    await share(app, items, 1, picture)
    await settle(app)
    expect(left()).toHaveLength(1)
    await appState(app, 'background')
    expect(left()).toEqual([])
  })
})
