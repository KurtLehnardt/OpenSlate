/** The note of the commands that were applied (./applied.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, eraseAll, exportJson, importBackup } = await import('../db/backup')
const { isTooOld, MAX_NOTES, noteApplied, QUEUE_DAYS, wasApplied } = await import('./applied')

const DAY = 86_400_000
const NOW = Date.parse('2026-12-29T15:00:00Z')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const stored = async () => JSON.parse((await kvGet(db, KV_KEYS.commandsApplied)) ?? '[]') as string[]

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('the note', () => {
  it('knows the ids that were applied, in any spelling, and no other', async () => {
    const swift = 'E621E1F8-C36C-495A-93FC-0C247A3E6E5F'
    expect(await wasApplied(db, swift)).toBe(false)
    await noteApplied(db, swift)
    expect(await wasApplied(db, swift)).toBe(true)
    expect(await wasApplied(db, swift.toLowerCase())).toBe(true)
    expect(await wasApplied(db, id(1))).toBe(false)
  })

  it('keeps a limited number, the newest', async () => {
    await kvSet(db, KV_KEYS.commandsApplied, JSON.stringify(Array.from({ length: MAX_NOTES }, (_, i) => id(i))))
    await noteApplied(db, id(9999))
    expect(await stored()).toHaveLength(MAX_NOTES)
    expect(await wasApplied(db, id(0))).toBe(false)
    expect(await wasApplied(db, id(1))).toBe(true)
    expect(await wasApplied(db, id(9999))).toBe(true)
  })

  it.each(['', 'not json', '{"a":1}', '7', 'null'])('starts again from %j', async (broken) => {
    await kvSet(db, KV_KEYS.commandsApplied, broken)
    expect(await wasApplied(db, id(1))).toBe(false)
    await noteApplied(db, id(1))
    expect(await wasApplied(db, id(1))).toBe(true)
  })

  it('drops only the broken entries', async () => {
    await kvSet(db, KV_KEYS.commandsApplied, JSON.stringify([id(1), ['x'], 5, null, id(2)]))
    await noteApplied(db, id(4))
    expect(await stored()).toEqual([id(1), id(2), id(4)])
  })

  it('does not tell the screens: a change of kv makes them read their settings and the device calendars again', async () => {
    await new Promise((done) => setTimeout(done, 5))
    const heard: string[] = []
    const stop = subscribe((table) => void heard.push(table))
    await noteApplied(db, id(1))
    await new Promise((done) => setTimeout(done, 5))
    stop()
    expect(heard).toEqual([])
  })
})

describe('isTooOld', () => {
  it('is for a command that waited for longer than the queue keeps one', () => {
    const said = (ms: number) => new Date(NOW - ms).toISOString()
    expect(isTooOld(said(0), NOW)).toBe(false)
    expect(isTooOld(said(QUEUE_DAYS * DAY), NOW)).toBe(false)
    expect(isTooOld(said(QUEUE_DAYS * DAY + 1), NOW)).toBe(true)
    // The clock was set back since.
    expect(isTooOld(said(-DAY), NOW)).toBe(false)
  })
})

describe('where the note goes', () => {
  beforeEach(async () => {
    await db.exec("INSERT INTO households (id, name) VALUES ('h1', 'Home')")
    await noteApplied(db, id(1))
  })

  it('is not in a backup, and a restore keeps the one of this device', async () => {
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.commandsApplied)
    const file = await exportJson(db)
    expect(JSON.stringify(file)).not.toContain(id(1))
    await importBackup(db, file)
    expect(await wasApplied(db, id(1))).toBe(true)
  })

  it('is gone after Erase all data', async () => {
    await eraseAll(db)
    expect(await wasApplied(db, id(1))).toBe(false)
  })

  it('is not in the change log', async () => {
    expect(await db.all("SELECT * FROM change_log WHERE table_name = 'kv'")).toEqual([])
  })
})
