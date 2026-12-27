/**
 * The picture travels with the name and the colour (#257) through everything a screen is built from. A member without
 * one gives the same objects as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { externalToCalendarEvent } from './external-calendar/to-calendar-event'
import type { ExternalEvent } from './external-calendar/types'
import { markDoneTargets } from './mark-done-for'
import { memberPickerItems } from './household/member-picker'
import { redeemerOptions } from './reward-redeemers'
import { boardProgress } from './task-board'
import { memberProgress } from './task-progress'
import { buildWallColumns } from './task-wall'
import { buildStarChips } from './tasks-segment'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

const { createRepos } = await import('./db/repos')

const FOX = 'emoji:🦊'
const bo = { id: 'bo', name: 'Bo', color: '#111111', role: 'child' as const, deleted_at: null, avatar_url: FOX }
const cy = { id: 'cy', name: 'Cy', color: '#222222', role: 'child' as const, deleted_at: null, avatar_url: null }

/** The first is Bo's, the second Cy's, who has no picture: no key at all. */
function carries(rows: readonly object[]) {
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({ avatar_url: FOX })
  expect(rows[1]).not.toHaveProperty('avatar_url')
}

describe('view models carry the picture', () => {
  it('wall columns, progress strips, star chips, redeemers, "mark done for" and the profile picker', () => {
    const now = new Date('2026-12-01T14:00:00.000Z')
    carries(buildWallColumns([], [bo, cy], 'America/New_York', now))
    carries(memberProgress([], [bo, cy], 'America/New_York', now))
    carries(boardProgress([], [bo, cy], { tz: 'America/New_York', now, scope: 'all', today: '2026-12-01', block: 'morning', bounds: { morning: '05:00', afternoon: '12:00', evening: '17:00' } } as never))
    carries(buildStarChips([bo, cy], [], null))
    carries(redeemerOptions([bo, cy], {}, 1))
    carries(markDoneTargets({ assigned_member_id: null } as never, [bo, cy], null))
    carries(memberPickerItems([bo, cy], null, '#000000'))
  })

  it('an external calendar event gives its members with their pictures', () => {
    const event = { key: 'k', title: 't', start: new Date('2026-12-01T10:00:00Z'), end: new Date('2026-12-01T11:00:00Z'), allDay: false, memberIds: ['bo', 'cy'], sourceKind: 'device', sourceName: 's', readOnly: true } as unknown as ExternalEvent
    carries(externalToCalendarEvent(event, { tz: 'America/New_York', members: [bo, cy] }).assignees!)
  })
})

describe('the repositories join the picture onto events and tasks', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('events.listRange gives each member with the picture, also a removed member of a past event', async () => {
    const repos = createRepos(db)
    const h = await repos.households.create({ name: 'Home', timezone: 'America/New_York' })
    const a = await repos.members.create({ household_id: h.id, name: 'Bo', color: '#111111', avatar_url: FOX })
    const b = await repos.members.create({ household_id: h.id, name: 'Cy', color: '#222222' })
    await repos.events.create({ household_id: h.id, title: 'Swim', start_time: '2026-12-01T10:00:00', memberIds: [a.id, b.id] })
    await repos.members.softDelete(a.id)
    const [view] = await repos.events.listRange(h.id, '2026-12-01T00:00:00', '2026-12-02T00:00:00')
    carries(view!.members)
  })
})
