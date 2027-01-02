import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { WidgetFileErased } from '../db/backup'

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => void secure.store.delete(key),
  getItemAsync: async (key: string) => secure.store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void secure.store.set(key, value),
}))

const {
  backupFlow,
  backupNulledMessage,
  eraseFlow,
  restoreFlow,
  NOT_ADMIN_TITLE,
  ERASE_SECURE_FAILED,
  ERASE_CACHES_FAILED,
  ERASE_SHARED_FAILED,
  ERASE_SHARED_UNREACHABLE,
  ERASE_WIDGETS_FAILED,
  ERASE_WIDGETS_UNREACHABLE,
  RESTORE_PHOTOS_NOTE,
} = await import('./flows')
const { ADMIN_ACCESS_EXPIRED_TITLE } = await import('../pin-guard')
const { exportJson } = await import('../db/backup')
const { BACKUP_TOO_LARGE_MESSAGE, MAX_BACKUP_CHARS, importBackup } = await import('../db/backup')
const { KV_KEYS, kvGet } = await import('../db/kv')

type Role = 'admin' | 'member' | 'child'
let db: ReturnType<typeof openNodeDriver>
let calls: string[]

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  secure.store.clear()
  calls = []
})
afterEach(() => db.close())

async function seed(name = 'Home') {
  await db.run(`INSERT INTO households (id, name) VALUES ('h1', ?)`, [name])
  await db.run(`INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Mum', 'admin', '#f00')`)
  await db.run(`INSERT INTO members (id, household_id, name, role, color) VALUES ('m2', 'h1', 'Kid', 'child', '#0f0')`)
  await db.run(`INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1')`)
}

/** Records every interaction in `calls`, in order. */
function makeUi(opts: { confirm?: boolean[]; pin?: boolean; pinSet?: boolean; accessNow?: () => boolean; role?: () => Role | null }) {
  const confirms = [...(opts.confirm ?? [])]
  return {
    currentMember: () => {
      const role = opts.role ? opts.role() : 'admin'
      return role ? { role } : null
    },
    isPinSet: vi.fn(async () => opts.pinSet ?? true),
    hasAdminAccessNow: vi.fn(async () => {
      calls.push('access-now')
      return opts.accessNow ? opts.accessNow() : true
    }),
    requestPin: vi.fn(async (title: string) => {
      calls.push(`pin:${title}`)
      return opts.pin ?? true
    }),
    confirm: vi.fn(async (title: string, _message?: string, _confirmText?: string) => {
      calls.push(`confirm:${title}`)
      return confirms.shift() ?? false
    }),
    alert: vi.fn(async (title: string, _message?: string) => {
      calls.push(`alert:${title}`)
    }),
  }
}

async function backupText(): Promise<string> {
  const src = openNodeDriver()
  try {
    await runMigrations(src)
    await src.run(`INSERT INTO households (id, name) VALUES ('hb', 'From backup')`)
    await src.run(`INSERT INTO members (id, household_id, name, role, color) VALUES ('mb', 'hb', 'Dad', 'admin', '#00f')`)
    return JSON.stringify(await exportJson(src))
  } finally {
    src.close()
  }
}

function restoreDeps(ui: ReturnType<typeof makeUi>, text: string | null) {
  return {
    ...ui,
    getDb: async () => db,
    pickFile: vi.fn(async () => {
      calls.push('pick')
      return text === null ? null : { uri: 'file:///cache/DocumentPicker/x.json', size: text.length }
    }),
    readText: vi.fn(async (uri: string) => {
      calls.push(`read:${uri}`)
      return text ?? ''
    }),
    deleteFile: vi.fn((uri: string) => void calls.push(`delete:${uri}`)),
  }
}

const householdName = async () => (await db.get<{ name: string }>('SELECT name FROM households'))?.name ?? null

describe('restoreFlow', () => {
  it('household sharing on: refused with the reason before the PIN or the picker, and nothing changes (sync spec 12.2)', async () => {
    await seed()
    await db.run(`INSERT INTO kv (key, value) VALUES ('sync.enabled', '1')`)
    const ui = makeUi({ confirm: [true] })
    const deps = { ...restoreDeps(ui, await backupText()), isSyncAvailable: () => true }
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(calls).toEqual(['alert:Household sharing is on'])
    expect(ui.alert.mock.calls[0][1]).toBe(
      'Turn off household sharing on this device first. A restore would replace the household on every device that shares it.'
    )
    expect(await householdName()).toBe('Home')
    // Turned off, the same restore goes ahead.
    await db.run(`DELETE FROM kv WHERE key = 'sync.enabled'`)
    calls = []
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).not.toBeNull()
    expect(await householdName()).toBe('From backup')
  })

  it('a build without household sync reads nothing new before the PIN; importBackup still refuses while sync.enabled is set', async () => {
    await seed()
    await db.run(`INSERT INTO kv (key, value) VALUES ('sync.enabled', '1')`)
    const ui = makeUi({ confirm: [true] })
    const base = restoreDeps(ui, await backupText())
    const queries: string[] = []
    const spyDb = new Proxy(db, {
      get(target, prop) {
        const v = Reflect.get(target, prop)
        if (typeof v !== 'function') return v
        return (...args: unknown[]) => {
          // The SQL and its bound values (kvGet binds the key).
          queries.push(JSON.stringify(args.slice(0, 2)))
          return v.apply(target, args)
        }
      },
    })
    let firstDb = -1
    const deps = {
      ...base,
      getDb: vi.fn(async () => {
        if (firstDb < 0) firstDb = calls.length
        return spyDb
      }),
    }
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    // The database is first asked for after the PIN and the picker, as before household sync.
    expect(calls.slice(0, 2)).toEqual(['pin:Restore from backup', 'pick'])
    expect(firstDb).toBeGreaterThanOrEqual(2)
    // No statement outside importBackup's own transaction names sync.enabled.
    expect(queries.length).toBeGreaterThan(0)
    expect(queries.some((q) => q.includes('sync.enabled'))).toBe(false)
    // The refusal inside importBackup's transaction still holds.
    expect(ui.alert.mock.calls.at(-1)?.[0]).toBe('Cannot restore')
    expect(await householdName()).toBe('Home')
  })

  it('a build with household sync: a database that cannot be opened gives the normal "Cannot restore" alert', async () => {
    const ui = makeUi({ confirm: [true] })
    const deps = {
      ...restoreDeps(ui, await backupText()),
      isSyncAvailable: () => true,
      getDb: async () => {
        throw new Error('database is locked')
      },
    }
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(calls).toEqual(['alert:Cannot restore'])
    expect(ui.alert.mock.calls[0][1]).toBe('database is locked')
  })

  it('asks for the PIN before the picker, deletes the cached copy, confirms with counts, then replaces the data', async () => {
    await seed()
    const ui = makeUi({ confirm: [true] })
    const deps = restoreDeps(ui, await backupText())
    const result = await restoreFlow(deps, { requireAdmin: true, pin: true })
    expect(result?.counts.members).toBe(1)
    expect(calls).toEqual([
      'pin:Restore from backup',
      'pick',
      'read:file:///cache/DocumentPicker/x.json',
      'delete:file:///cache/DocumentPicker/x.json',
      'confirm:Replace all data on this device?',
      'access-now', // the unlock window is re-checked right before the write
      'alert:Restore complete',
    ])
    expect(String(ui.confirm.mock.calls[0][1])).toMatch(/1 members/)
    expect(await householdName()).toBe('From backup')
    // The PIN was cleared by the restore: the alert names where to set it again on the More menu.
    expect(ui.alert.mock.calls.at(-1)?.[1]).toBe(
      'Your data has been restored. Set a Security PIN again in More > Security & data > Security PIN.'
    )
  })

  it('the restore confirm shows photo counts and says photos not in the backup are kept for 30 days', async () => {
    await seed()
    const ui = makeUi({ confirm: [false] })
    await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })
    const message = String(ui.confirm.mock.calls[0][1])
    expect(message).toMatch(/\n0 photo albums\n0 photos and videos\n/)
    expect(message).toContain(RESTORE_PHOTOS_NOTE)
    expect(RESTORE_PHOTOS_NOTE).toBe('Photos not in this backup are kept for 30 days in case you restore a newer backup.')
  })

  it('the restore confirm does not count the sections of a list as list items', async () => {
    await seed()
    const backup = JSON.parse(await backupText()) as { tables: Record<string, unknown[]> }
    const at = '2026-12-01T10:00:00.000Z'
    const row = { list_id: 'lb', checked: 0, sort_order: 0, section_id: null, created_at: at, updated_at: at }
    backup.tables.lists = [{ id: 'lb', household_id: 'hb', name: 'Groceries', created_at: at, updated_at: at }]
    backup.tables.list_items = [
      { ...row, id: 's', text: 'Dairy', is_section: 1 },
      { ...row, id: 'i', text: 'Milk', is_section: 0 },
    ]
    const ui = makeUi({ confirm: [false] })
    await restoreFlow(restoreDeps(ui, JSON.stringify(backup)), { requireAdmin: true, pin: true })
    expect(String(ui.confirm.mock.calls[0][1])).toContain('\n1 lists\n1 list items\n')
  })

  it('runs afterRestore once the data is replaced, and never when the restore is cancelled', async () => {
    await seed()
    const seen: (string | undefined)[] = []
    const after = vi.fn(async () => {
      seen.push(await householdName() ?? undefined)
    })
    const ok = restoreDeps(makeUi({ confirm: [true] }), await backupText())
    await restoreFlow({ ...ok, afterRestore: after }, { requireAdmin: true, pin: true })
    expect(after).toHaveBeenCalledOnce()
    expect(seen).toEqual(['From backup'])

    const cancelled = vi.fn(async () => undefined)
    const no = restoreDeps(makeUi({ confirm: [false] }), await backupText())
    expect(await restoreFlow({ ...no, afterRestore: cancelled }, { requireAdmin: true, pin: true })).toBeNull()
    expect(cancelled).not.toHaveBeenCalled()
  })

  it('a failing afterRestore is reported but the restore still completes', async () => {
    await seed()
    const err = new Error('disk')
    const onError = vi.fn()
    const deps = {
      ...restoreDeps(makeUi({ confirm: [true] }), await backupText()),
      afterRestore: vi.fn(async () => {
        throw err
      }),
      onError,
    }
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).not.toBeNull()
    expect(onError).toHaveBeenCalledWith(err)
    expect(calls.at(-1)).toBe('alert:Restore complete')
    expect(await householdName()).toBe('From backup')
  })

  it('a denied PIN opens nothing and changes nothing', async () => {
    await seed()
    const ui = makeUi({ pin: false, confirm: [true] })
    const deps = restoreDeps(ui, await backupText())
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(calls).toEqual(['pin:Restore from backup'])
    expect(deps.pickFile).not.toHaveBeenCalled()
    expect(await householdName()).toBe('Home')
  })

  it.each<Role>(['child', 'member'])('PIN set: a %s profile restores after the PIN (whichever profile)', async (role) => {
    await seed()
    const ui = makeUi({ role: () => role, confirm: [true] })
    const deps = restoreDeps(ui, await backupText())
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).not.toBeNull()
    expect(calls[0]).toBe('pin:Restore from backup')
    expect(await householdName()).toBe('From backup')
  })

  it.each<Role>(['child', 'member'])('no PIN set: a %s profile is blocked, without a PIN prompt', async (role) => {
    await seed()
    const ui = makeUi({ role: () => role, confirm: [true], pinSet: false })
    const deps = restoreDeps(ui, await backupText())
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(calls).toEqual([`alert:${NOT_ADMIN_TITLE}`])
    expect(ui.requestPin).not.toHaveBeenCalled()
    expect(await householdName()).toBe('Home')
  })

  it('PIN set: the unlock window closed before the write (picker left open) aborts without writing', async () => {
    await seed()
    const ui = makeUi({ role: () => 'child', confirm: [true], accessNow: () => false })
    expect(await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })).toBeNull()
    expect(calls.slice(-2)).toEqual(['access-now', `alert:${ADMIN_ACCESS_EXPIRED_TITLE}`])
    expect(await householdName()).toBe('Home')
  })

  it('PIN set: a throwing window check also aborts', async () => {
    await seed()
    const ui = makeUi({ confirm: [true] })
    ui.hasAdminAccessNow.mockRejectedValueOnce(new Error('x'))
    expect(await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })).toBeNull()
    expect(calls.at(-1)).toBe(`alert:${ADMIN_ACCESS_EXPIRED_TITLE}`)
    expect(await householdName()).toBe('Home')
  })

  it('no PIN set: an admin profile restores without a PIN prompt', async () => {
    await seed()
    const ui = makeUi({ confirm: [true], pinSet: false })
    expect(await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })).not.toBeNull()
    expect(ui.requestPin).not.toHaveBeenCalled()
    expect(calls[0]).toBe('pick')
  })

  it('no PIN set: no current profile is blocked too', async () => {
    await seed()
    const ui = makeUi({ role: () => null, pinSet: false })
    expect(await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })).toBeNull()
    expect(calls).toEqual([`alert:${NOT_ADMIN_TITLE}`])
  })

  it('a Keychain that cannot be read counts as PIN set (asks for the PIN, never skips the gate)', async () => {
    await seed()
    const ui = makeUi({ role: () => 'child', pin: false })
    ui.isPinSet.mockRejectedValueOnce(new Error('locked'))
    expect(await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })).toBeNull()
    expect(calls).toEqual(['pin:Restore from backup'])
  })

  it('no PIN set: re-checks the role right before writing (profile switched while confirming)', async () => {
    await seed()
    let role: Role = 'admin'
    const ui = makeUi({ role: () => role, pinSet: false })
    ui.confirm.mockImplementation(async (title: string) => {
      calls.push(`confirm:${title}`)
      role = 'child'
      return true
    })
    expect(await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: true, pin: true })).toBeNull()
    expect(calls.at(-1)).toBe(`alert:${NOT_ADMIN_TITLE}`)
    expect(await householdName()).toBe('Home')
  })

  it('onboarding: no admin requirement and no PIN, restores into an empty database', async () => {
    const ui = makeUi({ role: () => null, confirm: [true] })
    const result = await restoreFlow(restoreDeps(ui, await backupText()), { requireAdmin: false, pin: false })
    expect(result).not.toBeNull()
    expect(ui.requestPin).not.toHaveBeenCalled()
    expect(calls[0]).toBe('pick')
    expect(await householdName()).toBe('From backup')
    expect(await kvGet(db, KV_KEYS.onboardingComplete)).toBe('1')
  })

  it('cancelling the picker or the confirmation changes nothing', async () => {
    await seed()
    expect(await restoreFlow(restoreDeps(makeUi({}), null), { requireAdmin: true, pin: true })).toBeNull()
    const deps = restoreDeps(makeUi({ confirm: [false] }), await backupText())
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(deps.deleteFile).toHaveBeenCalledTimes(1)
    expect(await householdName()).toBe('Home')
  })

  it('an invalid file is reported, still deleted, and changes nothing', async () => {
    await seed()
    const deps = restoreDeps(makeUi({ confirm: [true] }), '{"format":"nope"}')
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(calls.slice(-2)).toEqual(['delete:file:///cache/DocumentPicker/x.json', 'alert:Cannot restore'])
    expect(await householdName()).toBe('Home')
  })

  it('a file over the size cap is not read, but its cached copy is deleted', async () => {
    await seed()
    const deps = restoreDeps(makeUi({}), 'x')
    deps.pickFile.mockResolvedValue({ uri: 'file:///big.json', size: 64 * 1024 * 1024 })
    expect(await restoreFlow(deps, { requireAdmin: true, pin: true })).toBeNull()
    expect(deps.readText).not.toHaveBeenCalled()
    expect(deps.deleteFile).toHaveBeenCalledWith('file:///big.json')
  })
})

describe('commands from Siri that wait', () => {
  /** The queue of the device. */
  const queue = (files: string[], works = true) => {
    const q = {
      files,
      ids: () => [...q.files],
      clear: vi.fn((ids: readonly string[], _opts?: { withAside?: boolean }) => {
        calls.push('clear')
        q.files = q.files.filter((id) => !works || !ids.includes(id))
        return works
      }),
    }
    return q
  }
  /** Answers the question with yes, and Siri saves one more command while it is on the screen. */
  const andLater = (ui: ReturnType<typeof makeUi>, q: ReturnType<typeof queue>) => {
    const confirm = ui.confirm.getMockImplementation()!
    ui.confirm.mockImplementation(async (...args) => {
      if (!q.files.includes('later')) q.files.push('later')
      return confirm(...args)
    })
    return ui
  }
  const NOTE = 'One thing you told Siri has not been added yet. It is deleted too.'
  const LEFT = 'Something you told Siri before could not be deleted, so it may still be added.'
  const gate = { requireAdmin: true, pin: true }
  const eraseWith = (ui: ReturnType<typeof makeUi>, waiting: ReturnType<typeof queue>) =>
    eraseFlow({ ...ui, getDb: async () => db, cancelNotifications: vi.fn(async () => {}), sweepCaches: vi.fn(), deleteWidgetFile: async () => 'gone' as const, waiting }, { stale: false })

  it('a restore says that they go, and deletes them after the import; one that was said later stays', async () => {
    await seed()
    const waiting = queue(['old'])
    const ui = andLater(makeUi({ confirm: [true] }), waiting)
    expect(await restoreFlow({ ...restoreDeps(ui, await backupText()), waiting }, gate)).not.toBeNull()
    expect(String(ui.confirm.mock.calls[0][1])).toContain(`\n\n${NOTE}`)
    expect(waiting.files).toEqual(['later'])
    expect(String(ui.alert.mock.calls.at(-1)?.[1])).not.toContain('Siri')
  })

  it('a question that mentioned none deletes none', async () => {
    await seed()
    const waiting = queue([])
    const ui = andLater(makeUi({ confirm: [true] }), waiting)
    expect(await restoreFlow({ ...restoreDeps(ui, await backupText()), waiting }, gate)).not.toBeNull()
    expect(String(ui.confirm.mock.calls[0][1])).not.toContain('Siri')
    expect(waiting.files).toEqual(['later'])
  })

  it('a backup that is refused by the import, or a full disk, loses none', async () => {
    await seed()
    const damaged = JSON.parse(await backupText())
    damaged.tables.members[0].household_id = 'nobody'
    const waiting = queue(['old'])
    const ui = makeUi({ confirm: [true, true] })
    expect(await restoreFlow({ ...restoreDeps(ui, JSON.stringify(damaged)), waiting }, gate)).toBeNull()
    expect(ui.alert.mock.calls.at(-1)?.[1]).toMatch(/Nothing was changed/)
    const full = { ...db, tx: <T,>(fn: (t: typeof db) => Promise<T>) => db.tx(async (t) => (await fn(t as typeof db), Promise.reject(new Error('database or disk is full')))) }
    expect(await restoreFlow({ ...restoreDeps(ui, await backupText()), getDb: async () => full as never, waiting }, gate)).toBeNull()
    expect(ui.alert.mock.calls.at(-1)).toEqual(['Cannot restore', 'database or disk is full'])
    expect(waiting.clear).not.toHaveBeenCalled()
    expect(waiting.files).toEqual(['old'])
    expect(await householdName()).toBe('Home')
  })

  it('a restore whose commands could not be deleted says so', async () => {
    await seed()
    const ui = makeUi({ confirm: [true] })
    expect(await restoreFlow({ ...restoreDeps(ui, await backupText()), waiting: queue(['old'], false) }, gate)).not.toBeNull()
    expect(ui.alert.mock.calls.at(-1)?.[0]).toBe('Restore complete')
    expect(String(ui.alert.mock.calls.at(-1)?.[1])).toContain(`\n\n${LEFT}`)
  })

  it('an erase deletes them first, with what is only shown any more; one that was said later stays', async () => {
    await seed()
    const waiting = queue(['old'])
    const ui = andLater(makeUi({ confirm: [true, true] }), waiting)
    expect(await eraseWith(ui, waiting)).not.toBeNull()
    expect(String(ui.confirm.mock.calls[0][1])).toContain(`\n\n${NOTE}`)
    expect(waiting.clear.mock.calls).toEqual([[['old'], { withAside: true }]])
    expect(waiting.files).toEqual(['later'])
    expect(await householdName()).toBeNull()
  })

  it('an erase that cannot delete them erases nothing else, and says no more than that', async () => {
    await seed()
    const ui = makeUi({ confirm: [true, true] })
    expect(await eraseWith(ui, queue(['old'], false))).toBeNull()
    expect(ui.alert.mock.calls.at(-1)).toEqual(['Erase failed', 'Not everything you told Siri could be deleted, so nothing else was erased. Please try again.'])
    expect(await householdName()).toBe('Home')
  })

  it('cancelled: they stay', async () => {
    await seed()
    const waiting = queue(['old'])
    await restoreFlow({ ...restoreDeps(makeUi({ confirm: [false] }), await backupText()), waiting }, gate)
    await eraseWith(makeUi({ confirm: [true, false] }), waiting)
    expect(waiting.files).toEqual(['old'])
  })
})

describe('eraseFlow', () => {
  const eraseDeps = (ui: ReturnType<typeof makeUi>) => ({
    ...ui,
    getDb: async () => db,
    cancelNotifications: vi.fn(async () => void calls.push('cancel-notifications')),
    sweepCaches: vi.fn(() => void calls.push('sweep')),
    deleteWidgetFile: vi.fn(async (): Promise<WidgetFileErased> => (calls.push('widgets'), 'gone')),
  })

  it('PIN first, then two confirmations, then erases', async () => {
    await seed()
    const deps = eraseDeps(makeUi({ confirm: [true, true] }))
    const result = await eraseFlow(deps, { stale: false })
    expect(result).toEqual({ notificationsCancelled: true, cachesSwept: true, secureCleared: true, widgetFile: 'gone' })
    expect(calls).toEqual([
      'pin:Erase all data',
      'confirm:Erase all data?',
      'confirm:Are you absolutely sure?',
      'access-now', // the unlock window is re-checked right before the write
      'cancel-notifications',
      'sweep',
      'widgets',
    ])
    expect(await householdName()).toBeNull()
    expect(String(deps.confirm.mock.calls[0][1])).toMatch(/photo album, photo and video/)
  })

  it('a denied PIN shows nothing else and erases nothing', async () => {
    await seed()
    const deps = eraseDeps(makeUi({ pin: false, confirm: [true, true] }))
    expect(await eraseFlow(deps, { stale: false })).toBeNull()
    expect(calls).toEqual(['pin:Erase all data'])
    expect(await householdName()).toBe('Home')
  })

  it('PIN set: a child profile erases after the PIN (whichever profile)', async () => {
    await seed()
    const deps = eraseDeps(makeUi({ role: () => 'child', confirm: [true, true] }))
    expect(await eraseFlow(deps, { stale: false })).not.toBeNull()
    expect(calls[0]).toBe('pin:Erase all data')
    expect(await householdName()).toBeNull()
  })

  it('PIN set: the unlock window closed during the confirmations aborts without erasing', async () => {
    await seed()
    const deps = eraseDeps(makeUi({ confirm: [true, true], accessNow: () => false }))
    expect(await eraseFlow(deps, { stale: false })).toBeNull()
    expect(calls.slice(-2)).toEqual(['access-now', `alert:${ADMIN_ACCESS_EXPIRED_TITLE}`])
    expect(deps.cancelNotifications).not.toHaveBeenCalled()
    expect(await householdName()).toBe('Home')
  })

  it('no PIN set: the window is not consulted; the role re-check still applies', async () => {
    await seed()
    const ui = makeUi({ confirm: [true, true], pinSet: false })
    expect(await eraseFlow(eraseDeps(ui), { stale: false })).not.toBeNull()
    expect(ui.hasAdminAccessNow).not.toHaveBeenCalled()
  })

  it('no PIN set: a child profile is blocked', async () => {
    await seed()
    const deps = eraseDeps(makeUi({ role: () => 'child', confirm: [true, true], pinSet: false }))
    expect(await eraseFlow(deps, { stale: false })).toBeNull()
    expect(calls).toEqual([`alert:${NOT_ADMIN_TITLE}`])
    expect(await householdName()).toBe('Home')
  })

  it('no PIN set: re-checks the role after the confirmations', async () => {
    await seed()
    let role: Role = 'admin'
    const ui = makeUi({ role: () => role, confirm: [true], pinSet: false })
    ui.confirm.mockImplementation(async (title: string) => {
      calls.push(`confirm:${title}`)
      if (title.startsWith('Are you')) role = 'child'
      return true
    })
    expect(await eraseFlow(eraseDeps(ui), { stale: false })).toBeNull()
    expect(await householdName()).toBe('Home')
  })

  it('either confirmation can cancel', async () => {
    await seed()
    expect(await eraseFlow(eraseDeps(makeUi({ confirm: [false] })), { stale: true })).toBeNull()
    expect(await eraseFlow(eraseDeps(makeUi({ confirm: [true, false] })), { stale: true })).toBeNull()
    expect(await householdName()).toBe('Home')
  })

  it('shows a visible error when the Keychain kept the PIN', async () => {
    await seed()
    secure.store.set('openslate.parental_pin_hash', 'x')
    const ui = makeUi({ confirm: [true, true] })
    const deps = eraseDeps(ui)
    // The Keychain keeps every key: deletes are ignored.
    const ss = await import('expo-secure-store')
    const del = vi.spyOn(ss, 'deleteItemAsync').mockImplementation(async () => undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const result = await eraseFlow(deps, { stale: false })
      expect(result?.secureCleared).toBe(false)
      expect(ui.alert).toHaveBeenCalledWith('PIN not removed yet', ERASE_SECURE_FAILED)
    } finally {
      del.mockRestore()
      warn.mockRestore()
    }
  })
})

describe('eraseFlow temporary files', () => {
  it('tells the user when temporary files could not be deleted', async () => {
    await seed()
    const ui = makeUi({ confirm: [true, true] })
    const deps = {
      ...ui,
      getDb: async () => db,
      cancelNotifications: vi.fn(async () => undefined),
      sweepCaches: vi.fn(() => {
        throw new Error('EACCES')
      }),
      deleteWidgetFile: async () => 'gone' as const,
    }
    const result = await eraseFlow(deps, { stale: false })
    expect(result?.cachesSwept).toBe(false)
    expect(ui.alert).toHaveBeenCalledWith('Some files remain', ERASE_CACHES_FAILED)
    expect(ERASE_CACHES_FAILED).toMatch(/removed the next time OpenSlate starts/)
  })

  it.each([
    ['gone', null],
    ['left', ERASE_SHARED_FAILED],
    ['unreachable', ERASE_SHARED_UNREACHABLE],
  ] as const)('what was shared to OpenSlate is %s: says so', async (sharedItems, message) => {
    await seed()
    const ui = makeUi({ confirm: [true, true] })
    const deps = {
      ...ui,
      getDb: async () => db,
      cancelNotifications: async () => undefined,
      sweepCaches: () => undefined,
      deleteWidgetFile: async () => 'gone' as const,
      deleteSharedItems: () => sharedItems,
    }
    expect(await eraseFlow(deps, { stale: false })).toMatchObject({ sharedItems })
    expect(ui.alert.mock.calls.map((call) => call[1])).toEqual(message ? [message] : [])
  })

  it.each([
    ['gone', null],
    ['left', ERASE_WIDGETS_FAILED],
    ['unreachable', ERASE_WIDGETS_UNREACHABLE],
  ] as const)('the file of the widgets is %s: says so, and never promises what this version cannot do', async (widgetFile, message) => {
    await seed()
    const ui = makeUi({ confirm: [true, true] })
    const deps = { ...ui, getDb: async () => db, cancelNotifications: async () => undefined, sweepCaches: () => undefined, deleteWidgetFile: async () => widgetFile }
    expect(await eraseFlow(deps, { stale: false })).toMatchObject({ widgetFile, cachesSwept: true })
    expect(ui.alert.mock.calls.map((call) => call[1])).toEqual(message ? [message] : [])
    expect(ERASE_WIDGETS_FAILED).toMatch(/removed the next time OpenSlate starts/)
    expect(ERASE_WIDGETS_UNREACHABLE).toMatch(/may still be on this device\. This version cannot delete it/)
    expect(await householdName()).toBeNull()
  })
})

describe('backupFlow', () => {
  const backupDeps = (shared: boolean | Error, pin: Parameters<typeof makeUi>[0] = { pinSet: false }) => ({
    ...makeUi(pin),
    alert: vi.fn(async (title: string) => void calls.push(`alert:${title}`)),
    getDb: async () => db,
    appVersion: '9.9.9',
    now: () => new Date('2026-12-06T10:00:00.000Z'),
    writeFile: vi.fn((name: string, text: string) => {
      calls.push(`write:${name}:${JSON.parse(text).format}`)
      return `file:///cache/${name}`
    }),
    share: vi.fn(async (uri: string) => {
      calls.push(`share:${uri}`)
      if (shared instanceof Error) throw shared
      return shared
    }),
    deleteFile: vi.fn((uri: string) => void calls.push(`delete:${uri}`)),
  })

  it('writes, shares, deletes the cache copy and records the backup time', async () => {
    await seed()
    expect(await backupFlow(backupDeps(true))).toBe(true)
    expect(calls).toEqual([
      'write:openslate-backup-2026-12-06.json:openslate-backup',
      'share:file:///cache/openslate-backup-2026-12-06.json',
      'delete:file:///cache/openslate-backup-2026-12-06.json',
    ])
    expect(await kvGet(db, KV_KEYS.lastBackupAt)).toBe('2026-12-06T10:00:00.000Z')
  })

  it('PIN set: asked for before anything is read, written or shared; a denied one makes no backup', async () => {
    await seed()
    for (const role of ['admin', 'child'] as const) {
      calls = []
      const denied = backupDeps(true, { pin: false, role: () => role })
      const getDb = vi.fn(denied.getDb)
      expect(await backupFlow({ ...denied, getDb })).toBe(false)
      expect(calls).toEqual(['pin:Back up'])
      expect(getDb).not.toHaveBeenCalled()
      expect(await kvGet(db, KV_KEYS.lastBackupAt)).toBeNull()
    }
    calls = []
    expect(await backupFlow(backupDeps(true, { pin: true, role: () => 'child' }))).toBe(true)
    expect(calls.map((c) => c.split(':')[0])).toEqual(['pin', 'access-now', 'write', 'share', 'delete'])
  })

  it('PIN set: the unlock window closed while a note was open: nothing is written or shared', async () => {
    await seed()
    for (const accessNow of [() => false, () => { throw new Error('locked') }]) {
      calls = []
      expect(await backupFlow(backupDeps(true, { accessNow }))).toBe(false)
      expect(calls).toEqual(['pin:Back up', 'access-now', `alert:${ADMIN_ACCESS_EXPIRED_TITLE}`])
      expect(await kvGet(db, KV_KEYS.lastBackupAt)).toBeNull()
    }
  })

  it('a Keychain that cannot be read counts as PIN set', async () => {
    await seed()
    const deps = { ...backupDeps(true, { pin: false }), isPinSet: async () => Promise.reject(new Error('locked')) }
    expect(await backupFlow(deps)).toBe(false)
    expect(calls).toEqual(['pin:Back up'])
  })

  it('no PIN set: open to every profile, as before', async () => {
    await seed()
    expect(await backupFlow(backupDeps(true, { pinSet: false, role: () => 'child' }))).toBe(true)
    expect(calls.filter((c) => c.startsWith('pin:'))).toEqual([])
  })

  it('a dismissed sheet still deletes the file and records nothing', async () => {
    await seed()
    expect(await backupFlow(backupDeps(false))).toBe(false)
    expect(calls.at(-1)).toBe('delete:file:///cache/openslate-backup-2026-12-06.json')
    expect(await kvGet(db, KV_KEYS.lastBackupAt)).toBeNull()
  })

  it('a failing share sheet still deletes the file and reports the error', async () => {
    await seed()
    expect(await backupFlow(backupDeps(new Error('no anchor')))).toBe(false)
    expect(calls.slice(-2)).toEqual(['delete:file:///cache/openslate-backup-2026-12-06.json', 'alert:Backup failed'])
  })
  it('refuses a backup larger than a restore accepts, before writing or sharing anything', async () => {
    await seed()
    await db.run(`INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Big')`)
    // Fewer characters than MAX_BACKUP_CHARS, but more UTF-8 bytes: the restore picker checks bytes.
    await db.run(`INSERT INTO list_items (id, list_id, text) VALUES ('i1', 'l1', ?)`, ['é'.repeat(MAX_BACKUP_CHARS / 2 + 1000)])
    const deps = backupDeps(true)
    expect(await backupFlow(deps)).toBe(false)
    expect(deps.writeFile).not.toHaveBeenCalled()
    expect(deps.share).not.toHaveBeenCalled()
    expect(deps.alert).toHaveBeenCalledWith('Backup failed', BACKUP_TOO_LARGE_MESSAGE)
    expect(await kvGet(db, KV_KEYS.lastBackupAt)).toBeNull()
  }, 60_000)

  it('a database with dangling references: the backup it makes restores, or it is refused before anything is written', async () => {
    await seed()
    await db.run(`INSERT INTO tasks (id, household_id, title) VALUES ('t1', 'h1', 'Dishes')`)
    await db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', 'm2', 1)`)
    await db.run(`INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries')`)
    await db.run(`INSERT INTO list_items (id, list_id, text) VALUES ('i1', 'l1', 'Milk')`)
    await db.exec('PRAGMA foreign_keys = OFF')
    await db.run(`UPDATE task_completions SET task_id = 'gone' WHERE id = 'c1'`)
    await db.exec('PRAGMA foreign_keys = ON')

    // Nullable: cleared in the file, reported, and the file restores.
    let written = ''
    const deps = backupDeps(true)
    deps.writeFile.mockImplementation((name: string, text: string) => {
      written = text
      return `file:///cache/${name}`
    })
    expect(await backupFlow(deps)).toBe(true)
    expect(deps.alert).toHaveBeenCalledWith('Some broken links were left out', backupNulledMessage(1))
    const fresh = openNodeDriver()
    try {
      await runMigrations(fresh)
      await expect(importBackup(fresh, written)).resolves.toMatchObject({ counts: expect.objectContaining({ task_completions: 1 }) })
    } finally {
      fresh.close()
    }

    // Required: refused before writing or sharing.
    await db.exec('PRAGMA foreign_keys = OFF')
    await db.run(`UPDATE list_items SET list_id = 'gone' WHERE id = 'i1'`)
    await db.exec('PRAGMA foreign_keys = ON')
    const refused = backupDeps(true)
    expect(await backupFlow(refused)).toBe(false)
    expect(refused.writeFile).not.toHaveBeenCalled()
    expect(refused.share).not.toHaveBeenCalled()
    expect(refused.alert).toHaveBeenCalledWith('Backup failed', expect.stringMatching(/some data on this device is damaged.*Please report this/))
  })

  it('refuses a backup its own restore would reject, with a clear message', async () => {
    await seed()
    // Written around the repository, which refuses captions this long.
    await db.run(`INSERT INTO media (id, household_id, file_name, caption) VALUES ('x1', 'h1', 'x1.jpg', ?)`, ['c'.repeat(501)])
    const deps = backupDeps(true)
    expect(await backupFlow(deps)).toBe(false)
    expect(deps.writeFile).not.toHaveBeenCalled()
    expect(deps.alert).toHaveBeenCalledWith(
      'Backup failed',
      expect.stringMatching(
        /^This backup could not be restored, so it was not made \(This backup is damaged: a photo caption is longer than 500 characters\)/
      )
    )
  })
})

describe('F12 calendar subscriptions in the backup screens', () => {
  it('the restore confirmation lists them, and the backup help says the file holds addresses', async () => {
    const { describeCounts, BACKUP_ADDRESS_NOTE } = await import('./flows')
    const counts = { ics_subscriptions: 3 } as Parameters<typeof describeCounts>[0]
    expect(describeCounts(counts)).toContain('3 calendar subscriptions')
    expect(BACKUP_ADDRESS_NOTE).toMatch(/addresses/)
    expect(BACKUP_ADDRESS_NOTE).toMatch(/private/)
  })
})

describe('sections of a list in the backup screens (schema v14)', () => {
  it('the restore confirmation does not count them as list items', async () => {
    const { describeCounts } = await import('./flows')
    const counts = { list_items: 3 } as Parameters<typeof describeCounts>[0]
    expect(describeCounts(counts, { list_items: [{ id: 'a', is_section: 0 }, { id: 'b', is_section: 1 }, { id: 'c', is_section: 0 }] })).toContain('2 list items')
  })
})

describe('repeating meals in the backup screens (schema v11)', () => {
  it('the restore confirmation counts them as "repeating meals", after the meals', async () => {
    const { describeCounts } = await import('./flows')
    const counts = { meals: 12, meal_series: 2 } as Parameters<typeof describeCounts>[0]
    const lines = describeCounts(counts).split('\n')
    expect(lines).toContain('2 repeating meals')
    expect(lines.indexOf('2 repeating meals')).toBeGreaterThan(lines.indexOf('12 meals'))
  })
})
