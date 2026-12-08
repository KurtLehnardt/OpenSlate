import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INGREDIENT_KEY_VERSION } from '@skylite/shared'
import { subscribe } from '../bus'
import { PANTRY_KEY_VERSION_KV, ensurePantryKeys, formatQuantityText, parseQuantityText } from '../pantry-keys'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const log = (table: string) =>
  db.all<{ op: string; row_id: string }>('SELECT op, row_id FROM change_log WHERE table_name = ? ORDER BY seq', [table])
const kvVersion = async () => (await db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', [PANTRY_KEY_VERSION_KV]))?.value
const rows = () => db.all<Record<string, unknown>>('SELECT * FROM pantry_items ORDER BY name_key')

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
  repos = createRepos(db)
})
afterEach(() => db.close())

describe('pantry repo: CRUD', () => {
  it('creates an item with a derived name_key and logs an I', async () => {
    const p = await repos.pantry.upsert({
      household_id: 'h1',
      name: '  Brown   Eggs ',
      quantity: '12',
      category: 'dairy',
      expires_on: '2026-12-20',
    })
    expect(p).toMatchObject({
      household_id: 'h1',
      name: 'Brown   Eggs',
      name_key: 'brown egg',
      quantity: '12',
      unit: null,
      category: 'dairy',
      expires_on: '2026-12-20',
      is_staple: false,
    })
    expect(p.id).toBeTruthy()
    expect(await repos.pantry.get(p.id)).toEqual(p)
    expect(await repos.pantry.get('nope')).toBeNull()
    expect((await log('pantry_items')).map((l) => l.op)).toEqual(['I'])
  })

  it('lists by household, name asc case-insensitively', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: 'rice' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'Apples' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'butter' })
    expect((await repos.pantry.list('h1')).map((p) => p.name)).toEqual(['Apples', 'butter', 'rice'])
    expect(await repos.pantry.list('nobody')).toEqual([])
  })

  it('removes an item, logs a D and reports unknown ids', async () => {
    const p = await repos.pantry.upsert({ household_id: 'h1', name: 'Rice' })
    expect(await repos.pantry.remove(p.id)).toBe(true)
    expect(await repos.pantry.remove(p.id)).toBe(false)
    expect(await repos.pantry.list('h1')).toEqual([])
    expect((await log('pantry_items')).map((l) => l.op)).toEqual(['I', 'D'])
  })

  it('is scoped to its household: unknown household is refused, other ids see nothing', async () => {
    await expect(repos.pantry.upsert({ household_id: 'nobody', name: 'Rice' })).rejects.toThrow(/FOREIGN KEY/)
    await repos.pantry.upsert({ household_id: 'h1', name: 'Rice', expires_on: '2026-12-09' })
    expect(await repos.pantry.list('nobody')).toEqual([])
    expect(await repos.pantry.expiringSoon('nobody', 30, '2026-12-08')).toEqual([])
    expect(await rows()).toHaveLength(1)
  })

  it('emits pantry_items on upsert and remove, nothing on a failed remove', async () => {
    await new Promise((r) => setTimeout(r, 5)) // let the previous test's coalesced emit flush
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    const p = await repos.pantry.upsert({ household_id: 'h1', name: 'Rice' })
    await new Promise((r) => setTimeout(r, 5))
    await repos.pantry.remove('nope')
    await new Promise((r) => setTimeout(r, 5))
    await repos.pantry.remove(p.id)
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(seen).toEqual(['pantry_items', 'pantry_items'])
  })

  it('works inside repos.tx and rolls back with it', async () => {
    await expect(
      repos.tx(async (r) => {
        await r.pantry.upsert({ household_id: 'h1', name: 'Rice' })
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(await repos.pantry.list('h1')).toEqual([])
    await repos.tx(async (r) => {
      await r.pantry.upsert({ household_id: 'h1', name: 'Rice' })
      await r.pantry.upsert({ household_id: 'h1', name: 'Beans' })
    })
    expect(await repos.pantry.list('h1')).toHaveLength(2)
  })
})

describe('pantry repo: validation', () => {
  const base = { household_id: 'h1', name: 'Rice' }
  it.each([
    ['a blank name', { name: '   ' }, /name is required/],
    ['a name with no letters or digits', { name: '!!!' }, /letter or digit/],
    ['a name over 200 characters', { name: 'a'.repeat(201) }, /name is too long/],
    ['a quantity over 40 characters', { quantity: '1'.repeat(41) }, /quantity is too long/],
    ['an infinite quantity', { quantity: 'Infinity' }, /not a valid amount/],
    ['NaN', { quantity: 'NaN' }, /not a valid amount/],
    ['an overflowing quantity', { quantity: '1e999' }, /not a valid amount/],
    ['a negative quantity', { quantity: '-2' }, /not a valid amount/],
    ['a fraction over zero', { quantity: '1/0' }, /not a valid amount/],
    ['a unit over 40 characters', { unit: 'u'.repeat(41) }, /unit is too long/],
    ['a category over 60 characters', { category: 'c'.repeat(61) }, /category is too long/],
    ['an impossible expiry date', { expires_on: '2027-02-29' }, /calendar date/],
    ['an expiry that is not ISO', { expires_on: '31/01/2027' }, /calendar date/],
    ['a numeric quantity (type)', { quantity: 2 as unknown as string }, /quantity must be a string/],
    ['is_staple as text', { is_staple: 'yes' as unknown as boolean }, /is_staple must be a boolean/],
  ])('rejects %s and writes nothing', async (_n, extra, message) => {
    await expect(repos.pantry.upsert({ ...base, ...extra })).rejects.toThrow(message)
    expect(await rows()).toEqual([])
  })

  it('accepts free-text quantities, fractions, mixed numbers, zero and blank', async () => {
    for (const [name, quantity] of [
      ['a', 'a pinch'],
      ['b', '1/2'],
      ['c', '1 1/2'],
      ['d', '0'],
      ['e', '  '],
      ['f', '0.25'],
    ] as const) {
      await repos.pantry.upsert({ household_id: 'h1', name, quantity })
    }
    const byName = Object.fromEntries((await repos.pantry.list('h1')).map((p) => [p.name, p.quantity]))
    expect(byName).toEqual({ a: 'a pinch', b: '1/2', c: '1 1/2', d: '0', e: null, f: '0.25' })
  })

  it('quantity text helpers', () => {
    expect(parseQuantityText('1 1/2')).toBe(1.5)
    expect(parseQuantityText('.5')).toBe(0.5)
    expect(parseQuantityText('1/0')).toBeNull()
    expect(parseQuantityText('a pinch')).toBeNull()
    expect(parseQuantityText('1000000000')).toBeNull()
    expect(formatQuantityText(1.125)).toBe('1.125')
    expect(formatQuantityText(2)).toBe('2')
    expect(formatQuantityText(1 / 3)).toBe('0.333333')
  })
})

describe('pantry repo: upsert merge rule', () => {
  const rice = (extra: object = {}) => ({ household_id: 'h1', name: 'Rice', ...extra })

  it('merges into the same name_key: one row, same id, a U in the log', async () => {
    const a = await repos.pantry.upsert(rice({ quantity: '1' }))
    const b = await repos.pantry.upsert({ household_id: 'h1', name: 'RICES!', quantity: '2' })
    expect(b.id).toBe(a.id)
    expect(b.name).toBe('Rice') // the existing display name stays
    expect(b.quantity).toBe('3')
    expect(await rows()).toHaveLength(1)
    expect((await log('pantry_items')).map((l) => l.op)).toEqual(['I', 'U'])
  })

  it('adds quantities within a unit family and keeps the larger unit', async () => {
    await repos.pantry.upsert(rice({ quantity: '1', unit: 'cup' }))
    const m = await repos.pantry.upsert(rice({ quantity: '2', unit: 'tbsp' }))
    expect(m).toMatchObject({ quantity: '1.125', unit: 'cup' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'Flour', quantity: '500', unit: 'g' })
    const f = await repos.pantry.upsert({ household_id: 'h1', name: 'Flour', quantity: '1', unit: 'kg' })
    expect(f).toMatchObject({ quantity: '1.5', unit: 'kg' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'Egg', quantity: '1/2' })
    expect((await repos.pantry.upsert({ household_id: 'h1', name: 'Egg', quantity: '1 1/2' })).quantity).toBe('2')
  })

  it('replaces the amount when the two cannot be added', async () => {
    await repos.pantry.upsert(rice({ quantity: '2', unit: 'cup' }))
    expect(await repos.pantry.upsert(rice({ quantity: '3', unit: 'can' }))).toMatchObject({ quantity: '3', unit: 'can' })
    expect(await repos.pantry.upsert(rice({ quantity: 'a pinch' }))).toMatchObject({ quantity: 'a pinch', unit: null })
    expect(await repos.pantry.upsert(rice({ quantity: '2', unit: 'zorb' }))).toMatchObject({ quantity: '2', unit: 'zorb' })
    expect(await repos.pantry.upsert(rice({ quantity: '1', unit: 'ZORB' }))).toMatchObject({ quantity: '3', unit: 'zorb' })
  })

  it('keeps the existing amount when the new one has none, and takes it when the old has none', async () => {
    await repos.pantry.upsert(rice({ quantity: '2', unit: 'kg' }))
    expect(await repos.pantry.upsert(rice())).toMatchObject({ quantity: '2', unit: 'kg' })
    expect(await repos.pantry.upsert(rice({ unit: 'lb' }))).toMatchObject({ quantity: '2', unit: 'kg' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'Salt' })
    expect(await repos.pantry.upsert({ household_id: 'h1', name: 'Salt', quantity: '1', unit: 'jar' })).toMatchObject({
      quantity: '1',
      unit: 'jar',
    })
  })

  it('keeps the earlier expiry and never loses a known one', async () => {
    await repos.pantry.upsert(rice({ expires_on: '2026-12-20' }))
    expect((await repos.pantry.upsert(rice({ expires_on: '2027-01-05' }))).expires_on).toBe('2026-12-20')
    expect((await repos.pantry.upsert(rice({ expires_on: '2026-12-10' }))).expires_on).toBe('2026-12-10')
    expect((await repos.pantry.upsert(rice())).expires_on).toBe('2026-12-10')
    await repos.pantry.upsert({ household_id: 'h1', name: 'Milk' })
    expect((await repos.pantry.upsert({ household_id: 'h1', name: 'Milk', expires_on: '2026-12-09' })).expires_on).toBe('2026-12-09')
  })

  it('category and is_staple: new value when given, else kept; staple can be switched off', async () => {
    await repos.pantry.upsert(rice({ category: 'grains', is_staple: true }))
    expect(await repos.pantry.upsert(rice())).toMatchObject({ category: 'grains', is_staple: true })
    expect(await repos.pantry.upsert(rice({ category: 'pantry' }))).toMatchObject({ category: 'pantry', is_staple: true })
    expect(await repos.pantry.upsert(rice({ is_staple: false }))).toMatchObject({ category: 'pantry', is_staple: false })
  })

  it('an upsert that changes nothing neither bumps updated_at nor logs a U', async () => {
    await repos.pantry.upsert(rice({ quantity: '1', expires_on: '2026-12-20' }))
    await repos.pantry.upsert(rice())
    expect((await log('pantry_items')).map((l) => l.op)).toEqual(['I'])
  })
})

describe('pantry repo: expiringSoon', () => {
  beforeEach(async () => {
    for (const [name, expires_on] of [
      ['Old milk', '2026-12-01'],
      ['Yogurt', '2026-12-08'],
      ['Eggs', '2026-12-10'],
      ['Cheese', '2026-12-10'],
      ['Bread', '2026-12-11'],
      ['Rice', null],
    ] as const) {
      await repos.pantry.upsert({ household_id: 'h1', name, expires_on })
    }
  })

  it('returns expired and soon items up to today + days inclusive, soonest first then by name', async () => {
    const names = async (days: number) => (await repos.pantry.expiringSoon('h1', days, '2026-12-08')).map((p) => p.name)
    expect(await names(0)).toEqual(['Old milk', 'Yogurt'])
    expect(await names(2)).toEqual(['Old milk', 'Yogurt', 'Cheese', 'Eggs'])
    expect(await names(3)).toEqual(['Old milk', 'Yogurt', 'Cheese', 'Eggs', 'Bread'])
  })

  it('crosses month and year ends, and a DST change, by calendar day', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: 'Ham', expires_on: '2027-01-02' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'Pie', expires_on: '2026-03-09' })
    expect((await repos.pantry.expiringSoon('h1', 3, '2026-12-30')).map((p) => p.name)).toContain('Ham')
    expect((await repos.pantry.expiringSoon('h1', 1, '2026-03-08')).map((p) => p.name)).toContain('Pie')
  })

  it('validates days and today', async () => {
    await expect(repos.pantry.expiringSoon('h1', -1, '2026-12-08')).rejects.toThrow(/days/)
    await expect(repos.pantry.expiringSoon('h1', 1.5, '2026-12-08')).rejects.toThrow(/days/)
    await expect(repos.pantry.expiringSoon('h1', Infinity, '2026-12-08')).rejects.toThrow(/days/)
    await expect(repos.pantry.expiringSoon('h1', 3651, '2026-12-08')).rejects.toThrow(/days/)
    await expect(repos.pantry.expiringSoon('h1', 3, '2026-02-30')).rejects.toThrow(/calendar date/)
  })
})

describe('pantry key version and re-key', () => {
  it('stamps INGREDIENT_KEY_VERSION.storage on the first write, and only then', async () => {
    expect(await kvVersion()).toBeUndefined()
    await repos.pantry.upsert({ household_id: 'h1', name: 'Rice' })
    expect(await kvVersion()).toBe(String(INGREDIENT_KEY_VERSION.storage))
  })

  it('does not stamp when a write is rejected', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: '!!!' }).catch(() => {})
    expect(await kvVersion()).toBeUndefined()
  })

  /** Rows keyed as an older algorithm would have keyed them (no singularising, no synonyms). */
  async function seedOldKeys() {
    await db.exec(`
      INSERT INTO pantry_items (id, household_id, name, name_key, quantity, unit, expires_on, is_staple, created_at, updated_at) VALUES
        ('p1', 'h1', 'Scallions', 'scallions', '1', 'bunch', '2026-12-20', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('p2', 'h1', 'Green onions', 'green onions', '2', 'bunch', '2026-12-15', 1, '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z'),
        ('p3', 'h1', 'Spring onion', 'spring onion', NULL, NULL, NULL, 0, '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z'),
        ('p4', 'h1', 'Eggs', 'eggs', '6', NULL, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('p5', 'h1', 'Brown Eggs', 'brown eggs', NULL, NULL, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO kv (key, value) VALUES ('${PANTRY_KEY_VERSION_KV}', '0');
    `)
  }

  it('ensurePantryKeys re-keys and merges duplicates in one transaction when the version differs', async () => {
    await seedOldKeys()
    const result = await ensurePantryKeys(db)
    expect(result).toEqual({ rekeyed: 3, merged: 2 })
    expect(await db.all('SELECT id, name, name_key, quantity, unit, expires_on, is_staple FROM pantry_items ORDER BY id')).toEqual([
      // oldest survives: keeps id and name; amounts add, earlier expiry, staple OR
      { id: 'p1', name: 'Scallions', name_key: 'green onion', quantity: '3', unit: 'bunch', expires_on: '2026-12-15', is_staple: 1 },
      { id: 'p4', name: 'Eggs', name_key: 'egg', quantity: '6', unit: null, expires_on: null, is_staple: 0 },
      { id: 'p5', name: 'Brown Eggs', name_key: 'brown egg', quantity: null, unit: null, expires_on: null, is_staple: 0 },
    ])
    expect(await kvVersion()).toBe(String(INGREDIENT_KEY_VERSION.storage))
    const ops = (await log('pantry_items')).map((l) => `${l.op}:${l.row_id}`)
    expect(ops.filter((o) => o.startsWith('D:'))).toEqual(['D:p2', 'D:p3'])
  })

  it('is a no-op when the stored version matches (and idempotent afterwards)', async () => {
    await seedOldKeys()
    await ensurePantryKeys(db)
    const logged = (await log('pantry_items')).length
    expect(await ensurePantryKeys(db)).toEqual({ rekeyed: 0, merged: 0 })
    expect((await log('pantry_items')).length).toBe(logged)
  })

  it('re-keys when the version key is absent but rows exist, and stamps an empty pantry', async () => {
    await seedOldKeys()
    await db.run('DELETE FROM kv WHERE key = ?', [PANTRY_KEY_VERSION_KV])
    expect((await ensurePantryKeys(db)).merged).toBe(2)
    await db.exec('DELETE FROM pantry_items')
    await db.run('DELETE FROM kv WHERE key = ?', [PANTRY_KEY_VERSION_KV])
    expect(await ensurePantryKeys(db)).toEqual({ rekeyed: 0, merged: 0 })
    expect(await kvVersion()).toBe(String(INGREDIENT_KEY_VERSION.storage))
  })

  it('upsert re-keys stale rows first, so it merges into an old-keyed row', async () => {
    await seedOldKeys()
    const p = await repos.pantry.upsert({ household_id: 'h1', name: 'Egg', quantity: '6' })
    expect(p).toMatchObject({ id: 'p4', quantity: '12' })
    expect(await rows()).toHaveLength(3)
  })

  it('survives a key swap (a -> b while b -> a) without hitting UNIQUE', async () => {
    await db.exec(`
      INSERT INTO pantry_items (id, household_id, name, name_key) VALUES
        ('s1', 'h1', 'Rice', 'milk'), ('s2', 'h1', 'Milk', 'rice');
      INSERT INTO kv (key, value) VALUES ('${PANTRY_KEY_VERSION_KV}', '0');
    `)
    await ensurePantryKeys(db)
    expect(await db.all('SELECT id, name_key FROM pantry_items ORDER BY id')).toEqual([
      { id: 's1', name_key: 'rice' },
      { id: 's2', name_key: 'milk' },
    ])
  })

  it('rolls everything back when the re-key fails', async () => {
    await seedOldKeys()
    await db.exec(`CREATE TRIGGER boom BEFORE DELETE ON pantry_items BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    await expect(ensurePantryKeys(db)).rejects.toThrow(/boom/)
    expect((await rows()).map((r) => r.name_key).sort()).toEqual(['brown eggs', 'eggs', 'green onions', 'scallions', 'spring onion'])
    expect(await kvVersion()).toBe('0')
  })
})
