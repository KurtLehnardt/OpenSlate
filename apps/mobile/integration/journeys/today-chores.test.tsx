/**
 * The chore tile of the Today screen and the link to the chore wall (docs/specs/today-screen.md 13, journey 3, and the
 * parts of sections 3 to 6 that concern them). The clock starts on Tuesday, 1 December 2026, at 15:12 in
 * America/New_York, on a shared iPad.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { saveTodaySettings } from '../../lib/today/store'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import type { SeedContext, SeedFn } from '../harness/seed'
import { DEVICES } from '../harness/world'

const drawn = vi.hoisted(() => ({ texts: [] as string[] }))
vi.mock('../../components/today/TodayText', async (original) => {
  const m = await original<typeof import('../../components/today/TodayText')>()
  return {
    ...m,
    TodayText: (props: Parameters<typeof m.TodayText>[0]) => {
      drawn.texts.push([props.children].flat().join(''))
      return m.TodayText(props)
    },
  }
})
beforeEach(() => void (drawn.texts = []))

const AFTERNOON = '2026-12-01T15:12:00'
const MINUTE = 60_000

type Home = SeedContext & { hid: string; ids: Record<string, string> }
const family =
  (names: string[], more?: (home: Home) => Promise<unknown>, show = true): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone: 'America/New_York',
      members: names.map((name, i) => ({ name, role: i === 0 ? ('admin' as const) : ('child' as const), color: MEMBER_COLORS[i % MEMBER_COLORS.length]! })),
    })
    const [{ id: hid }] = await driver.all<{ id: string }>('SELECT id FROM households')
    const ids = Object.fromEntries((await repos.members.list(hid)).map((m) => [m.name, m.id]))
    await driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', 'shared')`)
    await more?.({ repos, driver, hid, ids })
    // The app opens on the calendar, so that the test decides when Today is drawn for the first time.
    if (show) await saveTodaySettings(driver, { show: true, start: false })
  }

/** A daily chore of `who` (names); without anybody it is anyone's. */
const chore = ({ repos, hid, ids }: Home, title: string, who: string[] = [], more: Record<string, unknown> = {}) =>
  repos.tasks.create({ household_id: hid, title, star_value: 1, recurrence: 'DAILY', memberIds: who.map((n) => ids[n]!), ...more })

const NAMES = ['Ann', 'Ben', 'Mia']
/** Everything that decides a count: routines of another block, a chore for another day, a shared one, a skip, anyone's. */
const WEEK = async (home: Home) => {
  await chore(home, 'Brush teeth', ['Mia'], { time_block: 'morning' })
  await chore(home, 'Feed the cat', ['Mia'])
  await chore(home, 'Read', ['Mia'], { time_block: 'evening' })
  await chore(home, 'Bins', ['Mia'], { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR' })
  const table = await chore(home, 'Set the table', ['Ann', 'Mia'])
  const bed = await chore(home, 'Make the bed', ['Ben'])
  await chore(home, 'Water plants')
  await home.repos.tasks.complete(table.id, home.ids.Ann!)
  await home.repos.tasks.skip(bed.id, home.ids.Ben!, { onceSinceIso: '2026-12-01T05:00:00.000Z' })
}

/** The app on the Today tab. */
async function today(seed: SeedFn, options: RenderAppOptions = {}): Promise<App> {
  const app = await renderApp({ seed, now: AFTERNOON, ...options })
  await app.press('Today tab')
  expect(app.route().pathname).toBe('/today')
  return app
}

const column = (app: App) => app.screen.getByTestId('today-tiles')
const ROW = /(: \d+ of \d+ chores? done$)|(^\d+ more\. )/
const rowElements = (app: App) =>
  Array.from(column(app).querySelectorAll<HTMLElement>('[role=button]')).filter((el) => ROW.test(el.getAttribute('aria-label') ?? ''))
/** What VoiceOver says for each row of the tile. */
const rows = (app: App) => rowElements(app).map((el) => el.getAttribute('aria-label')!)
const headings = (app: App) =>
  app.screen.queryByTestId('today-tiles') ? Array.from(column(app).querySelectorAll('[role=header]')).map((el) => el.textContent) : []
/** How the rows are drawn: how many stand side by side, how many have a bar, and what each shows. */
const drawnAs = (app: App) => ({
  columns: new Set(rowElements(app).map((el) => el.parentElement)).size,
  bars: rowElements(app).filter((el) => el.querySelector('[role=progressbar]')).length,
  texts: rowElements(app).map((el) => el.textContent),
})
/** The wall: its title as VoiceOver reads it, or null when it is not up. */
const wall = (app: App) =>
  app.screen.queryByLabel('Exit wall display') ? app.screen.queryByLabel(/^Showing /)!.getAttribute('aria-label') : null
/** What the wall's own bars say. */
const wallCounts = (app: App) =>
  Array.from(app.screen.getByTestId('wall-board').querySelectorAll('[role=progressbar]')).map((el) => el.getAttribute('aria-label')!)
const boardScrolls = (app: App) => app.natives.scrolls.filter((s) => s.method === 'scrollTo').map((s) => (s.args[0] as { x?: number }).x)
/** A write from outside the UI, as household sync would make it. */
async function arrives(app: App, write: (home: Pick<Home, 'repos' | 'hid'>) => Promise<unknown>) {
  const repos = await app.repos()
  const { id: hid } = app.db.get<{ id: string }>('SELECT id FROM households')!
  await act(async () => void (await write({ repos, hid })))
  await app.waitForIdle()
}
const memberId = (app: App, name: string) => app.db.get<{ id: string }>('SELECT id FROM members WHERE name = ?', name)!.id
function readsFrom(app: App): string[] {
  const reads: string[] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch') reads.push(String(e.query.queryKey[0]))
    })
  }
  return reads
}

it("journey 3: a child's row opens the chore wall, a chore is ticked without a PIN, Exit returns and the count is one higher", async () => {
  const app = await today(family(['Ann', 'Ben', 'Mia', 'Zoe', 'Tom', 'Kim'], async (home) => void (await chore(home, 'Feed the cat', ['Mia']), await chore(home, 'Read', ['Mia']))))
  // A parent PIN, and nobody has tapped a profile on this wall.
  await act(async () => void (await (await import('../../lib/pin')).setPin('482915')))
  expect(rows(app)).toEqual(['Mia: 0 of 2 chores done'])

  await app.press(/^Mia: /)
  expect([app.route().pathname, wall(app)]).toEqual(['/tasks', 'Showing all tasks'])
  expect(app.route().params).toEqual({})
  // Mia's column is the third: two columns and their gaps to the left of it.
  expect(boardScrolls(app).at(-1)).toBe(2 * (240 + 16))

  await app.advance(500)
  await app.press(/^Feed the cat, Mia's chore/)
  expect(app.screen.dialogs()).toEqual([])
  expect(app.db.all('SELECT member_id FROM task_completions')).toEqual([{ member_id: memberId(app, 'Mia') }])

  await app.press('Exit wall display')
  expect(app.route().pathname).toBe('/today')
  expect(rows(app)).toEqual(['Mia: 1 of 2 chores done'])
  await app.advance(30_000)
})

describe('the counts are those of the wall that the tile opens', () => {
  it('routines of another block, another day, a shared chore, a skip and a chore of anyone', async () => {
    const app = await today(family(NAMES, WEEK))
    const tile = ['Ann: 1 of 1 chore done', 'Ben: 1 of 1 chore done', 'Mia: 0 of 4 chores done', 'Anyone: 0 of 1 chore done']
    expect(rows(app)).toEqual(tile)

    await app.press(/^Ann: /)
    expect(wallCounts(app)).toEqual(tile)
    await app.press('Exit wall display')

    // From another row, and after a change from elsewhere.
    await arrives(app, async ({ repos, hid }) => {
      const task = (await repos.tasks.list(hid)).find((t) => t.title === 'Brush teeth')!
      await repos.tasks.complete(task.id, memberId(app, 'Mia'))
    })
    expect(rows(app)[2]).toBe('Mia: 1 of 4 chores done')
    await app.press(/^Anyone: /)
    expect(wallCounts(app)).toEqual(['Ann: 1 of 1 chore done', 'Ben: 1 of 1 chore done', 'Mia: 1 of 4 chores done', 'Anyone: 0 of 1 chore done'])
    await app.advance(30_000)
  })

  it('all done: a check mark beside the number', async () => {
    const app = await today(family(NAMES, WEEK))
    expect(rowElements(app).map((el) => [el.textContent, el.querySelector('[data-icon=check]') !== null])).toEqual([
      ['AAnn1', true],
      ['BBen1', true],
      ['MMia0/4', false],
      ['Anyone0/1', false],
    ])
  })
})

describe('1, 4, 5, 8 and 10 people', () => {
  const PEOPLE = ['Ann', 'Ben', 'Cal', 'Dot', 'Eve', 'Fay', 'Gus', 'Hal', 'Ida', 'Jo']
  const each = (n: number) =>
    today(family(PEOPLE.slice(0, n), async (home) => {
      for (const name of PEOPLE.slice(0, n)) await chore(home, `Chore of ${name}`, [name])
    }))

  it.each([1, 4])('%i: one column, each with a bar', async (n) => {
    const app = await each(n)
    expect(drawnAs(app)).toEqual({ columns: 1, bars: n, texts: PEOPLE.slice(0, n).map((name) => `${name[0]}${name}0/1`) })
    expect(rows(app)).toEqual(PEOPLE.slice(0, n).map((name) => `${name}: 0 of 1 chore done`))
  })

  it.each([5, 8])('%i: two columns, the name above the count, no bar', async (n) => {
    const app = await each(n)
    expect(drawnAs(app)).toEqual({ columns: 2, bars: 0, texts: PEOPLE.slice(0, n).map((name) => `${name[0]}${name}0/1`) })
    // The first column is filled first, so VoiceOver reads the household's order.
    expect(rows(app)).toEqual(PEOPLE.slice(0, n).map((name) => `${name}: 0 of 1 chore done`))
    expect(rowElements(app)[0]!.parentElement!.children).toHaveLength(Math.ceil(n / 2))
  })

  it('10: seven people and "+3 more", which says who and how many and opens the wall at the first of them', async () => {
    const app = await each(10)
    const shown = drawnAs(app)
    expect([shown.columns, shown.bars, shown.texts.length, shown.texts.at(-1)]).toEqual([2, 0, 8, '+3 more'])
    expect(rows(app).at(-1)).toBe('3 more. Hal: 0 of 1 chore done. Ida: 0 of 1 chore done. Jo: 0 of 1 chore done')
    // VoiceOver says where a row leads, the last one too.
    expect(rowElements(app).map((el) => el.getAttribute('data-hint'))).toEqual(Array(8).fill('Opens the chore wall'))
    await app.press(/^3 more\. /)
    expect(wallCounts(app)).toHaveLength(10)
    // Hal's column is the eighth of ten: the board goes as far as it can, to its end.
    expect(boardScrolls(app).at(-1)).toBe(10 * (240 + 16) + 16 - (1080 - 96))
    await app.advance(30_000)
  })

  it('an emoji avatar stands in place of the initial, and a long name is cut to one line', async () => {
    const long = 'Maximiliana-Theodora'
    const app = await today(family([long], async (home) => {
      await home.repos.members.update(home.ids[long]!, { avatar_url: 'emoji:🐼' })
      await chore(home, 'Bins', [long])
    }))
    expect(rowElements(app)[0]!.textContent).toBe(`🐼${long}0/1`)
    expect(Array.from(column(app).querySelectorAll('[data-lines="1"]')).map((el) => el.textContent)).toContain(long)
    expect(rows(app)).toEqual([`${long}: 0 of 1 chore done`])
  })
})

describe('states', () => {
  it('in portrait, the chores stand in their own column, left of dinner and groceries', async () => {
    const app = await today(family(NAMES, (home) => chore(home, 'Bins', ['Mia'])), { device: { ...DEVICES.ipad, width: 810, height: 1080 } })
    const columns = Array.from(column(app).children).map((c) => Array.from(c.querySelectorAll('[role=header]')).map((el) => el.textContent))
    expect(columns).toEqual([['Chores'], ['Dinner', 'Groceries']])
    await app.advance(30_000)
  })

  it('a household without chores has no tile; the first chore brings it, removing the last takes it away', async () => {
    const app = await today(family(NAMES))
    expect(headings(app)).not.toContain('Chores')
    await arrives(app, ({ repos, hid }) => repos.tasks.create({ id: 't1', household_id: hid, title: 'Sweep', recurrence: 'DAILY' }))
    expect(headings(app)).toContain('Chores')
    expect(rows(app)).toEqual(['Anyone: 0 of 1 chore done'])
    await arrives(app, ({ repos }) => repos.tasks.remove('t1'))
    expect(headings(app)).not.toContain('Chores')
  })

  it('no chores today: one line, which opens the wall, and Exit returns', async () => {
    const app = await today(family(NAMES, (home) => chore(home, 'Bins', ['Mia'], { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR' })))
    expect(rows(app)).toEqual([])
    await app.press('No chores today')
    expect([app.route().pathname, wall(app), app.route().params]).toEqual(['/tasks', 'Showing all tasks', {}])
    await app.press('Exit wall display')
    expect(app.route().pathname).toBe('/today')
  })

  it("a member removed while shown: the row goes, and their chore is anyone's", async () => {
    const app = await today(family(NAMES, (home) => chore(home, 'Bins', ['Mia'])))
    expect(rows(app)).toEqual(['Mia: 0 of 1 chore done'])
    await arrives(app, ({ repos }) => repos.members.softDelete(memberId(app, 'Mia')))
    expect(rows(app)).toEqual(['Anyone: 0 of 1 chore done'])
    // Nobody left at all.
    await arrives(app, async ({ repos }) => {
      for (const name of ['Ann', 'Ben']) await repos.members.softDelete(memberId(app, name))
    })
    expect(rows(app)).toEqual(['Anyone: 0 of 1 chore done'])
  })

  it('midnight: the chores of the new day, not done yet', async () => {
    const app = await today(
      family(['Mia'], async (home) => {
        const daily = await chore(home, 'Feed the cat', ['Mia'])
        await chore(home, 'Bins', ['Mia'], { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=WE', due_date: '2026-11-04' })
        await home.repos.tasks.complete(daily.id, home.ids.Mia!, { completedAt: '2026-12-02T03:00:00.000Z' })
      }),
      { now: '2026-12-01T23:58:30' }
    )
    expect(rows(app)).toEqual(['Mia: 1 of 1 chore done'])
    await app.advance(2 * MINUTE)
    expect(rows(app)).toEqual(['Mia: 0 of 2 chores done'])
    await app.advance(10_000)
  })

  it('midnight with nothing ticked: the chore of the new weekday joins', async () => {
    const app = await today(
      family(['Mia'], async (home) => {
        await chore(home, 'Feed the cat', ['Mia'])
        await chore(home, 'Bins', ['Mia'], { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=WE', due_date: '2026-11-04' })
      }),
      { now: '2026-12-01T23:58:30' }
    )
    expect(rows(app)).toEqual(['Mia: 0 of 1 chore done'])
    await app.advance(2 * MINUTE)
    expect(rows(app)).toEqual(['Mia: 0 of 2 chores done'])
    await app.advance(10_000)
  })

  it('while the chores are read again for another zone, the rows stay', async () => {
    const app = await today(family(NAMES, (home) => chore(home, 'Bins', ['Mia'])))
    const repos = await app.repos()
    const real = repos.tasks.listWithCompletions
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    repos.tasks.listWithCompletions = (...args) => gate.then(() => real(...args))
    await act(async () => void (await repos.households.update({ timezone: 'America/Los_Angeles' }), await vi.advanceTimersByTimeAsync(1_000)))
    expect([headings(app).includes('Chores'), rows(app)]).toEqual([true, ['Mia: 0 of 1 chore done']])
    repos.tasks.listWithCompletions = real
    open()
    await app.waitForIdle()
    await app.advance(30_000)
  })

  it('the household moves to another time zone: what was done yesterday there no longer counts', async () => {
    const app = await today(
      family(['Mia'], async (home) => {
        const daily = await chore(home, 'Feed the cat', ['Mia'])
        // 01:00 on 1 December in New York, 22:00 on 30 November in Los Angeles.
        await home.repos.tasks.complete(daily.id, home.ids.Mia!, { completedAt: '2026-12-01T06:00:00.000Z' })
      })
    )
    expect(rows(app)).toEqual(['Mia: 1 of 1 chore done'])
    await arrives(app, ({ repos }) => repos.households.update({ timezone: 'America/Los_Angeles' }))
    expect(rows(app)).toEqual(['Mia: 0 of 1 chore done'])
    await app.advance(30_000)
  })

  it('a failed read says so, never "No chores today"; Try again reads it', async () => {
    const app = await renderApp({ seed: family(NAMES, (home) => chore(home, 'Bins', ['Mia'])), now: AFTERNOON })
    app.allowConsoleError(/disk/)
    const repos = await app.repos()
    const real = repos.tasks.listWithCompletions
    repos.tasks.listWithCompletions = () => Promise.reject(new Error('disk'))
    await act(async () => void (app.screen.getByLabel('Today tab').click(), await vi.advanceTimersByTimeAsync(5_000)))
    expect(app.screen.has('Could not load chores')).toBe(true)
    expect(app.screen.has('No chores today')).toBe(false)
    repos.tasks.listWithCompletions = real
    await app.press('Try loading chores again')
    expect(rows(app)).toEqual(['Mia: 0 of 1 chore done'])
    await app.advance(30_000)
  })

  it('a slow read: nothing for a moment, then a quiet shape, then the rows', async () => {
    const app = await renderApp({ seed: family(NAMES, (home) => chore(home, 'Bins', ['Mia'])), now: AFTERNOON })
    const repos = await app.repos()
    const real = repos.tasks.listWithCompletions
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    repos.tasks.listWithCompletions = (...args) => gate.then(() => real(...args))
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    await act(async () => void (app.screen.getByLabel('Today tab').click(), await vi.advanceTimersByTimeAsync(0)))
    expect(headings(app)).not.toContain('Chores')
    await pass(310)
    await pass(310)
    expect(app.screen.getByLabel('Loading chores')).toBeTruthy()
    expect(app.screen.has('No chores today')).toBe(false)
    repos.tasks.listWithCompletions = real
    open()
    await app.waitForIdle()
    expect(rows(app)).toEqual(['Mia: 0 of 1 chore done'])
    await app.advance(30_000)
  })
})

describe('the link to the wall', () => {
  const ONE = family(NAMES, (home) => chore(home, 'Bins', ['Mia'], { time_block: 'morning' }))

  it('opens it once: not again after Exit, on return to the tab or on a later link without it', async () => {
    const app = await today(ONE)
    await app.press(/^Mia: /)
    await app.press('Exit wall display')
    await app.press('Tasks tab')
    expect([app.route().pathname, wall(app), app.route().params]).toEqual(['/tasks', null, {}])
    await app.press('Today tab')
    await app.press('Tasks tab')
    expect(wall(app)).toBeNull()
    await app.advance(30_000)
  })

  it('the column stays in view while the board is laid out, until a finger touches the board', async () => {
    const app = await today(family(['Ann', 'Ben', 'Mia', 'Zoe', 'Tom', 'Kim'], (home) => chore(home, 'Bins', ['Mia'])))
    await app.press(/^Mia: /)
    const board = () => app.screen.getByTestId('wall-board') as HTMLElement & { __onContentSizeChange?: () => void }
    const x = 2 * (240 + 16)
    const before = boardScrolls(app).length
    await act(async () => board().__onContentSizeChange!())
    expect(boardScrolls(app).slice(before)).toEqual([x])
    await act(async () => void board().dispatchEvent(new Event('touchstart', { bubbles: true })))
    await act(async () => board().__onContentSizeChange!())
    // A chore for anyone adds a column, and the board is laid out anew: it stays where the finger left it.
    await arrives(app, ({ repos, hid }) => repos.tasks.create({ household_id: hid, title: 'Sweep', recurrence: 'DAILY' }))
    await act(async () => board().__onContentSizeChange!())
    expect(boardScrolls(app)).toHaveLength(before + 1)
    await app.advance(30_000)
  })

  it('left by the rail and back by Tasks, the wall stays as it was: not scrolled again, and Exit leads to the list', async () => {
    const app = await today(ONE)
    await app.press(/^Mia: /)
    await app.press('Show afternoon chores only')
    const scrolls = boardScrolls(app).length
    await app.press('Today tab')
    await app.press('Tasks tab')
    expect([wall(app), boardScrolls(app).length]).toEqual(['Showing what is due now, afternoon', scrolls])
    await app.press('Exit wall display')
    expect([app.route().pathname, wall(app)]).toEqual(['/tasks', null])

    // From a row again, Exit leads to Today again.
    await app.press('Today tab')
    await app.press(/^Mia: /)
    await app.press('Exit wall display')
    expect(app.route().pathname).toBe('/today')
    await app.advance(30_000)
  })

  it('a second tap right after a row ticks nothing off; a moment later a tap does', async () => {
    const app = await today(ONE)
    const done = () => app.db.all('SELECT * FROM task_completions').length
    await app.press(/^Mia: /)
    await app.advance(300)
    await app.press(/^Bins, Mia's chore/)
    expect([done(), app.screen.dialogs()]).toEqual([0, []])
    await app.advance(200)
    await app.press(/^Bins, Mia's chore/)
    expect(done()).toBe(1)
    await app.advance(30_000)
  })

  it('a later link without a person no longer brings the column of an earlier one into view', async () => {
    const app = await today(family(['Ann', 'Ben', 'Mia', 'Zoe', 'Tom', 'Kim'], (home) => chore(home, 'Bins', ['Mia'])))
    await app.press(/^Mia: /)
    await app.openLink('/tasks?wall=1&from=today')
    const scrolls = boardScrolls(app).length
    await act(async () => (app.screen.getByTestId('wall-board') as HTMLElement & { __onContentSizeChange?: () => void }).__onContentSizeChange!())
    expect(boardScrolls(app)).toHaveLength(scrolls)
    await app.advance(30_000)
  })

  it('opened from the Tasks tab, the wall behaves as before: "Now" first, its choice shared with the list, Exit stays', async () => {
    const app = await today(ONE)
    await app.press('Tasks tab')
    await app.press('Wall display')
    expect(wall(app)).toBe('Showing what is due now, afternoon')
    expect(boardScrolls(app)).toEqual([])
    await app.press('Show all chores')
    // A tap counts at once: no link opened this wall.
    await app.press(/^Bins, Mia's chore/)
    expect(app.db.all('SELECT * FROM task_completions')).toHaveLength(1)
    await app.press('Exit wall display')
    expect([app.route().pathname, wall(app)]).toEqual(['/tasks', null])
    expect(app.screen.getByLabel('Show all tasks').getAttribute('aria-selected')).toBe('true')
    await app.advance(30_000)
  })

  it('a wall opened from Today leaves the list and a later wall on their own choice', async () => {
    const app = await today(ONE)
    await app.press(/^Mia: /)
    await app.press('Exit wall display')
    await app.press('Tasks tab')
    expect(app.screen.getByLabel('Show all tasks').getAttribute('aria-selected')).toBe('false')
    await app.press('Wall display')
    expect(wall(app)).toBe('Showing what is due now, afternoon')
    await app.press('Exit wall display')
    expect(app.route().pathname).toBe('/tasks')
    await app.advance(30_000)
  })

  it('from outside the app: it shows the wall and writes nothing; unknown values do no harm', async () => {
    const app = await today(ONE)
    const stored = () => ['tasks', 'task_completions', 'kv', 'change_log'].map((t) => app.db.all(`SELECT * FROM ${t}`))
    const before = stored()
    for (const link of ['/tasks?wall=0', '/tasks?wall=true', '/tasks?wall=', '/tasks?member=nobody', '/tasks?from=today']) {
      await app.openLink(link)
      expect([app.route().pathname, wall(app), app.route().params], link).toEqual(['/tasks', null, {}])
    }
    await app.openLink('/tasks?wall=1&member=nobody&from=elsewhere')
    expect([wall(app), app.route().params, boardScrolls(app)]).toEqual(['Showing what is due now, afternoon', {}, []])
    await app.press('Exit wall display')
    expect(app.route().pathname).toBe('/tasks')
    expect(app.screen.dialogs()).toEqual([])
    expect(stored()).toEqual(before)
    await app.advance(30_000)
  })

  it('a link that starts the app opens the wall; from Today, Exit leads there only where Today shows', async () => {
    const app = await today(ONE)
    await app.relaunch('/tasks?wall=1&from=today')
    expect(wall(app)).toBe('Showing all tasks')
    await app.press('Exit wall display')
    expect(app.route().pathname).toBe('/today')

    await app.relaunch('/tasks?segment=tasks')
    expect([app.route().pathname, app.route().params]).toEqual(['/tasks', {}])

    await app.navigate('/settings/today')
    await app.press('Show Today')
    await app.openLink('/tasks?wall=1&from=today')
    await app.press('Exit wall display')
    expect([app.route().pathname, wall(app)]).toEqual(['/tasks', null])
    await app.advance(30_000)
  })

  it('a link to a segment closes a wall opened from Today, and the next one behaves as before', async () => {
    const app = await today(ONE)
    await app.press(/^Mia: /)
    await app.openLink('/tasks?segment=tasks')
    expect(wall(app)).toBeNull()
    await app.press('Wall display')
    expect(wall(app)).toBe('Showing what is due now, afternoon')
    await app.press('Exit wall display')
    expect(app.route().pathname).toBe('/tasks')
    await app.advance(30_000)
  })
})

describe('the switch and the cost', () => {
  const ONE = (show = true) => family(NAMES, (home) => chore(home, 'Bins', ['Mia']), show)

  it('switched off: no tile, the chores are not read, and the choice is stored for the backup', async () => {
    const app = await today(ONE())
    await app.navigate('/settings/today')
    await app.press('Chores')
    expect(app.db.all(`SELECT value FROM kv WHERE key = 'today.tiles'`)).toEqual([{ value: '{"chores":false}' }])
    // Also with the chores already read.
    await app.press('Back')
    expect([app.route().pathname, headings(app).includes('Chores')]).toEqual(['/today', false])
    await app.relaunch()
    const reads = readsFrom(app)
    await app.press('Today tab')
    expect(headings(app)).not.toContain('Chores')
    expect(reads.filter((k) => k === 'tasks')).toEqual([])
  })

  it('with Today off, the chores are not read at the start', async () => {
    const app = await renderApp({ seed: ONE(false), now: AFTERNOON })
    const keys = app.natives.queryClients.flatMap((c) => c.getQueryCache().getAll().map((q) => q.queryKey[0]))
    expect(keys.filter((k) => k === 'tasks' || k === 'today-tiles')).toEqual([])
    expect(drawn.texts).toEqual([])
  })

  it('at rest the tile is not drawn again and nothing is read', async () => {
    const app = await today(ONE())
    await app.advance(10_000)
    const reads = readsFrom(app)
    drawn.texts = []
    await app.advance(5 * MINUTE)
    expect([drawn.texts.filter((t) => /Chores|Mia|0\/1/.test(t)), reads]).toEqual([[], []])
  })
})
