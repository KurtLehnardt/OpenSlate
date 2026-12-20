import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}))

const { runMigrations } = await import('../../db/migrations')
const { openNodeDriver } = await import('../../db/testing/node-driver')
const { groceryRowVisible, groceryScreenAccess, grocerySections, hasKrogerDetails, krogerSupported, turnOffKrogerLabs } = await import('./availability')
const { entryVisible, decideEntry } = await import('./entry')
const { isKrogerLabsOn, setKrogerLabs } = await import('./labs')
const { getSavedStore, saveStore } = await import('./store')
const { memoryStorage } = await import('./testing/fake-fetch')

const creds = { clientId: 'id', clientSecret: 'secret' }
const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: 1 }
const store = { locationId: '01400376', name: 'Kroger Landen' }

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('where the feature is offered', () => {
  it('is iOS only', () => {
    expect(krogerSupported('ios')).toBe(true)
    expect(krogerSupported('android')).toBe(false)
    expect(krogerSupported('web')).toBe(false)
  })
  it('hides the Grocery store row on Android even if Labs is somehow on', () => {
    expect(groceryRowVisible({ os: 'android', labsOn: true, hasDetails: true })).toBe(false)
  })
})

describe('the Send to Kroger button on a list', () => {
  it('is hidden when Labs is off, whatever the list', () => {
    expect(entryVisible({ labsOn: false, listType: 'shopping' })).toBe(false)
    expect(decideEntry({ labsOn: false, listType: 'shopping', connected: true, storeChosen: true })).toBe('hidden')
  })
  it('shows on shopping lists with Labs on, even when not connected (the tap then leads to setup)', () => {
    expect(entryVisible({ labsOn: true, listType: 'shopping' })).toBe(true)
    expect(decideEntry({ labsOn: true, listType: 'shopping', connected: false, storeChosen: false })).toBe('setup')
  })
  it('is hidden on other list types with Labs on', () => {
    expect(entryVisible({ labsOn: true, listType: 'todo' })).toBe(false)
    expect(entryVisible({ labsOn: true, listType: 'other' })).toBe(false)
    // A list made before list types existed counts as a shopping list.
    expect(entryVisible({ labsOn: true, listType: undefined })).toBe(true)
  })
})

describe('turning Labs off', () => {
  it('with the answer "keep": the switch goes off but the credentials, tokens and store stay, and the row stays visible', async () => {
    const mem = memoryStorage({ creds, tokens })
    await setKrogerLabs(db, true)
    await saveStore(db, store)
    const reset = vi.fn()
    await turnOffKrogerLabs({ d: db, storage: mem.storage, resetClient: reset }, false)
    expect(await isKrogerLabsOn(db)).toBe(false)
    expect(mem.peek()).toEqual({ creds, tokens })
    expect(await getSavedStore(db)).toEqual(store)
    expect(reset).not.toHaveBeenCalled()
    const has = await hasKrogerDetails(mem.storage, await getSavedStore(db))
    expect(has).toBe(true)
    expect(groceryRowVisible({ os: 'ios', labsOn: false, hasDetails: has })).toBe(true)
    expect(groceryScreenAccess({ os: 'ios', labsOn: false, hasDetails: has })).toBe('open')
  })

  it('with the answer "remove": disconnect, clear the store and reset the client, and the row goes away', async () => {
    const mem = memoryStorage({ creds, tokens })
    await setKrogerLabs(db, true)
    await saveStore(db, store)
    const reset = vi.fn()
    await turnOffKrogerLabs({ d: db, storage: mem.storage, resetClient: reset }, true)
    expect(await isKrogerLabsOn(db)).toBe(false)
    expect(mem.peek()).toEqual({ creds: null, tokens: null })
    expect(mem.writes).toContain('clearAll')
    expect(await getSavedStore(db)).toBeNull()
    expect(reset).toHaveBeenCalledTimes(1)
    const has = await hasKrogerDetails(mem.storage, await getSavedStore(db))
    expect(has).toBe(false)
    expect(groceryRowVisible({ os: 'ios', labsOn: false, hasDetails: has })).toBe(false)
  })

  it('a stale link to the Grocery store screen leaves when Labs is off and nothing is saved', () => {
    expect(groceryScreenAccess({ os: 'ios', labsOn: false, hasDetails: false })).toBe('redirect')
    expect(groceryScreenAccess({ os: 'ios', labsOn: true, hasDetails: false })).toBe('open')
    expect(groceryScreenAccess({ os: 'android', labsOn: true, hasDetails: true })).toBe('redirect')
  })

  it('counts any one saved item as Kroger details', async () => {
    expect(await hasKrogerDetails(memoryStorage().storage, null)).toBe(false)
    expect(await hasKrogerDetails(memoryStorage({ creds }).storage, null)).toBe(true)
    expect(await hasKrogerDetails(memoryStorage({ tokens }).storage, null)).toBe(true)
    expect(await hasKrogerDetails(memoryStorage().storage, store)).toBe(true)
  })
})

describe('the Grocery store screen with Labs off and details kept', () => {
  it('shows only Disconnect, no Connect or Choose store', () => {
    expect(grocerySections({ labsOn: false })).toBe('disconnect_only')
    expect(groceryScreenAccess({ os: 'ios', labsOn: false, hasDetails: true })).toBe('open')
  })
  it('shows the whole form with Labs on', () => {
    expect(grocerySections({ labsOn: true })).toBe('full')
  })
})
