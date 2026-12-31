/**
 * Celebrations for finished chores (issue #525): a small one for each chore ticked here, a large one after a person's
 * last chore of the day. The clock starts on Tuesday, 1 December 2026, at 15:12 in America/New_York, on an iPad.
 */
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { renderApp, type App } from '../harness/app'
import type { SeedContext, SeedFn } from '../harness/seed'

const AFTERNOON = '2026-12-01T15:12:00'
const SMALL_MS = 1_100
const LARGE_MS = 2_400

type Home = SeedContext & { hid: string; ids: Record<string, string> }

/** Mum (admin), Mia with an emoji, Ben; `more` writes their chores. A shared iPad unless `mode` says otherwise. */
const family =
  (more: (home: Home) => Promise<unknown>, mode: 'shared' | 'personal' = 'shared'): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone: 'America/New_York',
      members: ['Mum', 'Mia', 'Ben'].map((name, i) => ({ name, role: i === 0 ? ('admin' as const) : ('child' as const), color: MEMBER_COLORS[i]! })),
    })
    const [{ id: hid }] = await driver.all<{ id: string }>('SELECT id FROM households')
    const ids = Object.fromEntries((await repos.members.list(hid)).map((m) => [m.name, m.id]))
    await repos.members.update(ids.Mia!, { avatar_url: 'emoji:🐼' })
    await driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', ?)`, [mode])
    await more({ repos, driver, hid, ids })
  }

const chore = ({ repos, hid, ids }: Home, title: string, who: string) =>
  repos.tasks.create({ household_id: hid, title, star_value: 1, recurrence: 'DAILY', memberIds: who === 'anyone' ? [] : [ids[who]!] })

const TWO_AND_ONE = async (home: Home) => {
  await chore(home, 'Bed', 'Mia')
  await chore(home, 'Cat', 'Mia')
  await chore(home, 'Dog', 'Ben')
}

const shown = (app: App, kind: 'small' | 'large') => app.screen.queryByTestId(`celebration-${kind}`)
/** What is up: nothing, 'small' or 'large', with the large one's words. */
const up = (app: App) => {
  const large = shown(app, 'large')
  return large ? `large: ${large.textContent}` : shown(app, 'small') ? 'small' : null
}
const said = (app: App) => app.natives.announcements.filter((a) => a.startsWith('Well done') || a.includes('finished all chores'))
const celebrationDays = (app: App) =>
  Object.keys(JSON.parse(app.db.get<{ value: string }>(`SELECT value FROM kv WHERE key = 'celebrations.shown'`)?.value ?? '{}') as object).length
/** The app leaves the front: 'inactive' for Face ID or Control Center, 'background' when it is put away. */
async function appState(app: App, ...states: ('active' | 'inactive' | 'background')[]) {
  for (const state of states) {
    await act(async () => {
      app.natives.appState.current = state
      for (const listener of [...app.natives.appState.listeners]) listener(state)
    })
  }
  await app.waitForIdle()
}

/** A restart, once the calendar's own timers after a launch or a visit are over (the leak guard counts them). */
async function restart(app: App) {
  await app.advance(30_000)
  await app.relaunch()
}

async function openWall(app: App) {
  await app.press('Tasks tab')
  await app.press('Wall display')
}
const tick = (app: App, title: string, who: string) => app.press(new RegExp(`^${title}, ${who}'s chore`))

it('each tick a small one, the last of the day a large one, two people one after the other, once a day also after Undo and a restart', async () => {
  const app = await renderApp({ seed: family(TWO_AND_ONE), now: AFTERNOON })
  await openWall(app)
  expect([up(app), said(app)]).toEqual([null, []])

  await tick(app, 'Bed', 'Mia')
  expect(up(app)).toBe('small')
  expect(said(app)).toEqual(['Well done, Mia'])
  // It takes no touch and VoiceOver does not find it.
  expect(shown(app, 'small')!.getAttribute('data-pointer-events')).toBe('none')
  expect(shown(app, 'small')!.getAttribute('data-important')).toBe('no-hide-descendants')
  await app.advance(SMALL_MS)
  expect(up(app)).toBeNull()

  // Mia's last, and Ben's only one right after it: the next tap is taken while the first still shows.
  await tick(app, 'Cat', 'Mia')
  expect(up(app)).toBe('large: 🐼All done!Mia')
  await tick(app, 'Dog', 'Ben')
  expect(app.db.all('SELECT * FROM task_completions')).toHaveLength(3)
  expect(up(app)).toBe('large: 🐼All done!Mia')
  await app.advance(LARGE_MS)
  // Ben has no emoji: the initial.
  expect(up(app)).toBe('large: BAll done!Ben')
  expect(said(app)).toEqual(['Well done, Mia', 'Mia finished all chores for today', 'Ben finished all chores for today'])
  await app.advance(LARGE_MS)
  expect(up(app)).toBeNull()
  expect(celebrationDays(app)).toBe(2)

  // Undo from the toast celebrates nothing; the new tick gets a small one only.
  await app.press('Undo')
  expect(up(app)).toBeNull()
  await tick(app, 'Dog', 'Ben')
  expect(up(app)).toBe('small')
  await app.advance(SMALL_MS)

  // After a restart: nothing at launch, and Mia's chore undone and ticked again is a small one.
  const cat = app.db.get<{ id: string }>(`SELECT c.id FROM task_completions c JOIN tasks t ON t.id = c.task_id WHERE t.title = 'Cat'`)!.id
  await act(async () => void (await (await app.repos()).tasks.undoCompletion(cat)))
  await app.waitForIdle()
  await restart(app)
  expect([up(app), said(app).length]).toEqual([null, 4])
  await openWall(app)
  expect(up(app)).toBeNull()
  await tick(app, 'Cat', 'Mia')
  expect(up(app)).toBe('small')
  await app.advance(30_000)
})

describe('Undo while a large one is not over', () => {
  const LAST_TWO = family(async (home) => {
    await chore(home, 'Cat', 'Mia')
    await chore(home, 'Dog', 'Ben')
  })

  it('one that waits does not come, and the real finish still gets it', async () => {
    const app = await renderApp({ seed: LAST_TWO, now: AFTERNOON })
    await openWall(app)
    await tick(app, 'Cat', 'Mia')
    await tick(app, 'Dog', 'Ben')
    await app.press('Undo')
    expect(up(app)).toBe('large: 🐼All done!Mia')
    await app.advance(LARGE_MS)
    expect([up(app), celebrationDays(app)]).toEqual([null, 1])
    await tick(app, 'Dog', 'Ben')
    expect(up(app)).toBe('large: BAll done!Ben')
    await app.advance(30_000)
  })

  it('the one that shows ends, and does not use up the day', async () => {
    const app = await renderApp({ seed: LAST_TWO, now: AFTERNOON })
    await openWall(app)
    await tick(app, 'Dog', 'Ben')
    expect([up(app), celebrationDays(app)]).toEqual(['large: BAll done!Ben', 1])
    await app.press('Undo')
    expect([up(app), celebrationDays(app)]).toEqual([null, 0])
    await tick(app, 'Dog', 'Ben')
    expect(up(app)).toBe('large: BAll done!Ben')
    await app.advance(30_000)
  })

  it('the one that waits comes right away when the one that shows is undone', async () => {
    const app = await renderApp({ seed: LAST_TWO, now: AFTERNOON })
    await openWall(app)
    await tick(app, 'Cat', 'Mia')
    await tick(app, 'Dog', 'Ben')
    const cat = app.db.get<{ id: string }>(`SELECT c.id FROM task_completions c JOIN tasks t ON t.id = c.task_id WHERE t.title = 'Cat'`)!.id
    await act(async () => void (await (await app.repos()).tasks.undoCompletion(cat)))
    await app.waitForIdle()
    expect([up(app), celebrationDays(app)]).toEqual(['large: BAll done!Ben', 1])
    await app.advance(30_000)
  })
})

it('put in the background, nothing that shows or waits comes back; only inactive keeps it', async () => {
  const app = await renderApp({
    seed: family(async (home) => {
      await chore(home, 'Cat', 'Mia')
      await chore(home, 'Dog', 'Ben')
    }),
    now: '2026-12-01T23:59:58',
  })
  await openWall(app)
  await tick(app, 'Cat', 'Mia')
  await tick(app, 'Dog', 'Ben')
  await appState(app, 'inactive', 'active')
  expect(up(app)).toBe('large: 🐼All done!Mia')
  await appState(app, 'inactive', 'background')
  expect(up(app)).toBeNull()
  await appState(app, 'active')
  await app.advance(LARGE_MS)
  expect([up(app), said(app), celebrationDays(app)]).toEqual([null, ['Mia finished all chores for today'], 1])
  await app.advance(30_000)
})

it('a tick behind the PIN: nothing when it is cancelled, celebrated when it is accepted', async () => {
  const app = await renderApp({ seed: family((home) => chore(home, 'Cat', 'Mia'), 'personal'), now: AFTERNOON })
  await act(async () => void (await (await import('../../lib/pin')).setPin('482915')))
  await openWall(app)
  // While the PIN is asked for the completion waits on it, so the app does not settle as press() expects.
  const tap = async (label: string) => {
    await act(async () => (app.screen.getByLabel(label) as HTMLElement).click())
    for (let i = 0; i < 40; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(i === 0 ? 600 : 1)))
  }
  const askForMia = async () => {
    await app.press(/^Cat, Mia's chore/)
    await tap('Mark done for Mia')
    expect(app.screen.getByLabel('Unlock')).toBeTruthy()
  }
  await askForMia()
  await tap('Cancel')
  await app.waitForIdle()
  expect([up(app), app.db.all('SELECT * FROM task_completions'), celebrationDays(app)]).toEqual([null, [], 0])

  await askForMia()
  for (const digit of '482915') await tap(digit)
  await tap('Unlock')
  await app.waitForIdle()
  expect(app.db.all('SELECT * FROM task_completions')).toHaveLength(1)
  expect(up(app)).toBe('large: 🐼All done!Mia')
  await app.advance(30_000)
})

it('the next day it comes again', async () => {
  const app = await renderApp({ seed: family((home) => chore(home, 'Bed', 'Mia')), now: '2026-12-01T23:59:00' })
  await openWall(app)
  await tick(app, 'Bed', 'Mia')
  expect(up(app)).toBe('large: 🐼All done!Mia')
  await app.advance(2 * 60_000)
  expect(up(app)).toBeNull()
  await tick(app, 'Bed', 'Mia')
  expect(up(app)).toBe('large: 🐼All done!Mia')
  await app.advance(30_000)
})

it('a chore that arrives from elsewhere is not celebrated, and does not use up the day', async () => {
  const app = await renderApp({ seed: family(TWO_AND_ONE), now: AFTERNOON })
  await openWall(app)
  await act(async () => {
    const repos = await app.repos()
    const tasks = app.db.all<{ id: string; title: string }>('SELECT id, title FROM tasks')
    const member = app.db.get<{ id: string }>(`SELECT id FROM members WHERE name = 'Mia'`)!.id
    for (const t of tasks.filter((t) => t.title !== 'Dog')) await repos.tasks.complete(t.id, member)
  })
  await app.waitForIdle()
  expect(app.screen.getByLabel(/^Bed, Mia's chore.*done today/)).toBeTruthy()
  expect([up(app), said(app), celebrationDays(app)]).toEqual([null, [], 0])
  await restart(app)
  await openWall(app)
  expect([up(app), said(app)]).toEqual([null, []])
})

describe('every place where a chore is ticked', () => {
  /** The card's actions on the list, as a long list of them reads on iOS. */
  async function fromCard(app: App, card: RegExp, action: string) {
    await app.press(card)
    const sheet = app.natives.actionSheets.at(-1)!
    await act(async () => sheet.callback(sheet.options.options.indexOf(action)))
    await app.waitForIdle()
  }

  it('the list, the task screen and "Mark done for…"', async () => {
    const app = await renderApp({
      seed: family(async (home) => {
        await chore(home, 'Bins', 'Mum')
        await chore(home, 'Mail', 'Mum')
        await chore(home, 'Bed', 'Mia')
        await chore(home, 'Cat', 'Mia')
      }, 'personal'),
      now: AFTERNOON,
    })
    await app.press('Tasks tab')
    await fromCard(app, /^Bins, assigned to Mum/, 'Mark Done')
    expect([up(app), said(app)]).toEqual(['small', ['Well done, Mum']])

    // A parent for a child, through the sheet.
    await fromCard(app, /^Bed, assigned to Mia/, 'Mark done for…')
    await app.press('Mark done for Mia')
    expect([up(app), said(app).at(-1)]).toEqual(['small', 'Well done, Mia'])
    await app.advance(SMALL_MS)

    const mail = app.db.get<{ id: string }>(`SELECT id FROM tasks WHERE title = 'Mail'`)!.id
    await app.navigate(`/task/${mail}`)
    await app.press('Mark task done')
    expect(up(app)).toBe('large: MAll done!Mum')
    await app.advance(30_000)
  })
})

describe('the setting', () => {
  const choose = async (app: App, name: RegExp) => {
    await app.navigate('/settings/appearance')
    await app.press(name)
  }

  it('is All; Small leaves out the large one, Off everything, over a restart', async () => {
    const app = await renderApp({ seed: family(TWO_AND_ONE), now: AFTERNOON })
    await app.navigate('/settings/appearance')
    expect(app.screen.getByLabel(/^Celebrations: All\./).getAttribute('aria-selected')).toBe('true')
    await app.press(/^Celebrations: Small\./)
    await restart(app)
    await openWall(app)
    await tick(app, 'Dog', 'Ben')
    expect([up(app), celebrationDays(app)]).toEqual(['small', 0])
    await app.advance(SMALL_MS)

    await choose(app, /^Celebrations: Off\./)
    await restart(app)
    await openWall(app)
    await tick(app, 'Bed', 'Mia')
    await tick(app, 'Cat', 'Mia')
    expect([up(app), said(app)]).toEqual([null, ['Well done, Ben']])
    expect(app.db.get(`SELECT value FROM kv WHERE key = 'celebrations.level'`)).toEqual({ value: 'off' })
    await app.advance(30_000)
  })
})

describe('it ends at once, and does not come back', () => {
  const ONE = family((home) => chore(home, 'Bed', 'Mia'))

  it('when another tab comes up', async () => {
    const app = await renderApp({ seed: ONE, now: AFTERNOON })
    await openWall(app)
    await tick(app, 'Bed', 'Mia')
    expect(up(app)).not.toBeNull()
    await app.press('Lists tab')
    await app.press('Tasks tab')
    expect(up(app)).toBeNull()
  })

  it('when Rewards is opened', async () => {
    const app = await renderApp({ seed: ONE, now: AFTERNOON })
    await app.press('Tasks tab')
    await app.press(/^Bed, assigned to Mia/)
    const sheet = app.natives.actionSheets.at(-1)!
    await act(async () => sheet.callback(sheet.options.options.indexOf('Mark Done')))
    await app.waitForIdle()
    // On a shared display Mark Done asks who did it.
    await app.press('Mark done for Mia')
    expect(up(app)).not.toBeNull()
    await app.press('Rewards')
    expect(up(app)).toBeNull()
    await app.advance(30_000)
  })

  it('when sleep mode darkens the screen', async () => {
    const app = await renderApp({
      seed: family(async (home) => {
        await home.repos.households.update({ sleep_start: '22:00', sleep_end: '06:00' })
        await chore(home, 'Bed', 'Mia')
      }),
      now: '2026-12-01T21:59:59',
    })
    await openWall(app)
    await tick(app, 'Bed', 'Mia')
    expect(up(app)).not.toBeNull()
    await app.advance(1_500)
    expect(app.screen.dialogs()).toHaveLength(1)
    expect(document.querySelector('[data-testid^="celebration-"]')).toBeNull()
    await app.advance(30_000)
  })
})

it('with Reduce Motion a still picture, which goes away by itself', async () => {
  const app = await renderApp({ seed: family(TWO_AND_ONE), now: AFTERNOON, natives: (w) => void (w.reduceMotion = true) })
  await openWall(app)
  await tick(app, 'Dog', 'Ben')
  expect([up(app), said(app)]).toEqual(['large: BAll done!Ben', ['Ben finished all chores for today']])
  await app.advance(LARGE_MS - 500)
  expect(up(app)).not.toBeNull()
  await app.advance(500)
  expect(up(app)).toBeNull()
  await app.advance(30_000)
})
