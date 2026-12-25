/**
 * Searching an item with other words and "See more" on the send screen (issue #415), on the real screen.
 * Kroger is a fake route; nothing here reaches the network.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { SECURE_KEYS } from '../../lib/db/kv'
import { APP_TOKEN_RESPONSE } from '../../lib/grocery/kroger/testing/fixtures'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const SEND = '/grocery/kroger-send?listId=shop'
const FIELD = 'Search words for whole milk'
const CHANGE = 'Change search for whole milk'
const SUBMIT = 'Search Kroger with these words for whole milk'
const SEE_MORE = 'See more matches for whole milk'
const BACK = 'Back to the original search for whole milk'

const seed: SeedFn = async (ctx) => {
  await seedHousehold(ctx)
  const { setKrogerLabs } = await import('../../lib/grocery/kroger/labs')
  const { saveStore } = await import('../../lib/grocery/kroger/store')
  const household = await ctx.repos.households.get()
  await ctx.repos.lists.create({ id: 'shop', household_id: household!.id, name: 'Groceries', list_type: 'shopping' })
  await ctx.repos.listItems.create({ list_id: 'shop', text: 'whole milk' })
  await setKrogerLabs(ctx.driver, true)
  await saveStore(ctx.driver, { locationId: '01400376', name: 'Test Store', chain: 'SMITHS', chainChecked: true })
}

const upc = (family: number, n: number) => `${family}${String(n).padStart(12, '0')}`
/** Products `from`..`to` of a family: "Whole Milk number 1" and so on, in Kroger's order. */
const products = (family: number, name: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    productId: upc(family, from + i),
    upc: upc(family, from + i),
    description: `${name} number ${from + i}`,
    items: [{ inventory: { stockLevel: 'HIGH' }, price: { regular: 2 }, size: '1 gal' }],
  }))
const answer = (data: unknown[], total: number) => new Response(JSON.stringify({ data, meta: { pagination: { total } } }), { status: 200 })

interface Fake {
  app: App
  /** The term and start of each product search, as Kroger got them. */
  searches: Array<[string | null, string | null]>
  puts: Array<{ body: unknown; reply: (status: number) => void }>
  /** Product searches that wait for the test: set `hold` to start holding. */
  held: Array<(r: Response) => void>
  hold: { on: boolean; fail: boolean }
}

async function onSendScreen(opts: RenderAppOptions = {}): Promise<Fake> {
  const app = await renderApp({ seed, ...opts })
  const fake: Fake = { app, searches: [], puts: [], held: [], hold: { on: false, fail: false } }
  app.natives.fetchRoutes.push(({ url, method, body }) => {
    if (method === 'PUT' && url.endsWith('/v1/cart/add')) return new Promise<Response>((resolve) => fake.puts.push({ body, reply: (status) => resolve(new Response(null, { status })) }))
    if (url.endsWith('/v1/connect/oauth2/token')) return new Response(JSON.stringify(APP_TOKEN_RESPONSE), { status: 200 })
    if (!url.includes('/v1/products?')) return undefined
    const q = new URL(url).searchParams
    const term = q.get('filter.term')
    const start = q.get('filter.start')
    fake.searches.push([term, start])
    if (fake.hold.on) return new Promise<Response>((resolve) => fake.held.push(resolve))
    if (fake.hold.fail) return new Response(null, { status: 500 })
    if (term === 'whole milk') return answer(products(1, 'Whole Milk', 1, 4), 4)
    if (term === 'oat milk') return start === '10' ? answer(products(2, 'Oat Milk', 10, 14), 14) : answer(products(2, 'Oat Milk', 1, 10), 14)
    return answer([], 0)
  })
  const keychain = app.natives.keychain
  keychain.set(SECURE_KEYS.krogerClientId, 'fake-client-id')
  keychain.set(SECURE_KEYS.krogerClientSecret, 'fake-client-secret')
  keychain.set(SECURE_KEYS.krogerAccessToken, 'fake-access-token')
  keychain.set(SECURE_KEYS.krogerRefreshToken, 'fake-refresh-token')
  keychain.set(SECURE_KEYS.krogerExpiresAt, String(Date.now() + 24 * 3_600_000))
  await app.navigate(SEND)
  return fake
}

/** The products listed, top to bottom, by description. */
const listed = (app: App) =>
  app.screen.getAllPressable(/Double tap to (include|leave out)/).map((el) => /(Whole|Oat) Milk number \d+/.exec(el.getAttribute('aria-label') ?? '')![0])
const names = (family: 'Whole' | 'Oat', from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${family} Milk number ${from + i}`)
const include = (app: App, name: string) => app.press(new RegExp(`${name}, .*Double tap to include`))

async function searchWords(app: App, words: string) {
  await app.press(CHANGE)
  await app.type(FIELD, words)
  await app.submit(FIELD)
}

async function appState(app: App, state: 'active' | 'inactive' | 'background') {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

describe('searching an item with other words on the Kroger send screen', () => {
  it.each(['ipad', 'iphone'] as const)('searches other words, takes a result from See more, and sends its UPC once (%s)', async (device) => {
    const { app, searches, puts } = await onSendScreen({ device })
    await app.press('Search Kroger for 1 item')
    expect(listed(app)).toEqual(names('Whole', 1, 3))

    await app.press(CHANGE)
    expect((app.screen.fields()[0] as HTMLInputElement).value).toBe('whole milk')
    await app.type(FIELD, 'oat milk')
    expect(searches).toHaveLength(1) // nothing is sent while typing
    await app.submit(FIELD)

    expect(searches.at(-1)).toEqual(['oat milk', null])
    expect(app.screen.text()).toContain('Searched for: oat milk')
    expect(app.screen.fields()).toHaveLength(0)
    expect(listed(app)).toEqual(names('Oat', 1, 3))
    expect(app.natives.announcements.at(-1)).toBe('3 matches for whole milk.')

    await app.press(SEE_MORE)
    expect(listed(app)).toEqual(names('Oat', 1, 6))
    expect(app.natives.announcements.at(-1)).toBe('3 more matches for whole milk.')
    await app.press(SEE_MORE)
    expect(listed(app)).toEqual(names('Oat', 1, 9))
    expect(searches).toHaveLength(2) // the loaded ones cost no request
    await app.press(SEE_MORE)
    expect(listed(app)).toEqual([...names('Oat', 1, 10), ...names('Oat', 11, 12)])
    expect(searches.at(-1)).toEqual(['oat milk', '10'])
    await app.press(SEE_MORE)
    expect(listed(app)).toEqual(names('Oat', 1, 14))
    expect(app.screen.text()).toContain('No more matches')
    expect(app.screen.queryByLabel(SEE_MORE)).toBeNull()

    await include(app, 'Oat Milk number 11')
    await app.press('Add 1 to Kroger cart')
    await app.answerAlert('Add to my Kroger cart')
    expect(app.screen.getByLabel(CHANGE).getAttribute('aria-disabled')).toBe('true')
    expect(app.screen.getByLabel(BACK).getAttribute('aria-disabled')).toBe('true')
    await act(async () => puts[0].reply(204))
    await app.waitForIdle()
    expect(app.screen.text()).toContain('Added 1 item to your Kroger cart.')
    expect(puts).toHaveLength(1)
    expect(JSON.parse(String(puts[0].body))).toEqual({ items: [{ upc: upc(2, 11), quantity: 1, modality: 'PICKUP' }] })
    // The words are not written to the database.
    const tables = app.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    for (const t of tables) expect(JSON.stringify(app.db.all(`SELECT * FROM "${t.name}"`)), t.name).not.toContain('oat milk')
  })

  it('keeps the chosen product through other words and back', async () => {
    const { app, searches } = await onSendScreen()
    await app.press('Search Kroger for 1 item')
    await include(app, 'Whole Milk number 2')
    await app.press('More Whole Milk number 2')

    await searchWords(app, 'oat milk')
    expect(listed(app)).toEqual(['Whole Milk number 2', ...names('Oat', 1, 3)])
    expect(app.screen.text()).toContain('Your choice from an earlier search')
    expect(app.screen.queryByLabel('Add 1 to Kroger cart')).not.toBeNull()
    expect(app.screen.text()).toContain('2')

    const before = searches.length
    await app.press(BACK)
    expect(searches).toHaveLength(before)
    expect(listed(app)).toEqual(names('Whole', 1, 3))
    expect(app.screen.text()).not.toContain('Searched for')
    expect(app.screen.getByLabel(/Whole Milk number 2, .*Included/)).toBeTruthy()
    expect(app.screen.getByLabel('Quantity 2')).toBeTruthy()
  })

  it('offers the field when nothing was found and after an error, and says when words are too short', async () => {
    const { app, searches, hold } = await onSendScreen()
    app.allowConsoleError(/kroger/)
    // Before any search: the item can be searched with other words straight away.
    await searchWords(app, 'ab')
    expect(app.screen.text()).toContain('Type at least 3 characters to search Kroger.')
    expect(searches).toHaveLength(0)
    await app.type(FIELD, 'rye bread')
    await app.submit(FIELD)
    expect(app.screen.text()).toContain('Kroger found nothing for these words at your store.')
    expect(app.screen.queryByLabel(CHANGE)).not.toBeNull()
    expect(app.screen.queryByLabel('Add to Kroger cart. Include at least one product first.')).not.toBeNull()

    hold.fail = true
    await app.press(CHANGE)
    await app.press(SUBMIT)
    expect(app.screen.text()).toContain('Kroger reported a problem.')
    expect(app.screen.queryByLabel(CHANGE)).not.toBeNull()
    hold.fail = false
    await app.press('Search again for whole milk')
    expect(searches.at(-1)).toEqual(['rye bread', null])

    await app.press(CHANGE)
    await app.press('Cancel the search change for whole milk')
    expect(app.screen.fields()).toHaveLength(0)
  })

  it('keeps what is shown when a further page fails, and tries again', async () => {
    const { app, hold } = await onSendScreen()
    app.allowConsoleError(/kroger/)
    await searchWords(app, 'oat milk')
    for (let i = 0; i < 2; i++) await app.press(SEE_MORE)
    hold.fail = true
    await app.press(SEE_MORE)
    expect(listed(app)).toEqual(names('Oat', 1, 10))
    expect(app.screen.text()).toContain('Kroger reported a problem.')
    hold.fail = false
    await app.press('Try again to see more for whole milk')
    expect(listed(app)).toEqual(names('Oat', 1, 12))
  })

  it('drops the typed words and the open field when the app leaves the front, also while a search is out', async () => {
    const { app, held, hold } = await onSendScreen()
    await searchWords(app, 'oat milk')
    await include(app, 'Oat Milk number 1')
    hold.on = true
    await searchWords(app, 'secret words')
    // The earlier results stay while the new ones load, and nothing can be added yet.
    expect(listed(app)).toEqual(names('Oat', 1, 3))
    expect(app.screen.getByLabel('Add 1 to Kroger cart').getAttribute('aria-disabled')).toBe('true')
    await app.press(CHANGE)
    await app.type(FIELD, 'more secrets')

    await appState(app, 'inactive')
    await act(async () => held[0](answer(products(2, 'Oat Milk', 1, 3), 3)))
    await appState(app, 'active')
    expect(app.screen.fields()).toHaveLength(0)
    expect(app.screen.text()).not.toMatch(/secret|Searched for|Oat Milk/)
    expect(app.screen.text()).toContain('Not searched yet.')
    await app.press(CHANGE)
    expect((app.screen.fields()[0] as HTMLInputElement).value).toBe('whole milk')
  })

  it('brings the field into view when it takes the keyboard, and again when the screen shrinks', async () => {
    const { app } = await onSendScreen({ device: 'iphone' })
    await app.press(CHANGE)
    // Nothing is laid out here: report where the row is, as the device would.
    type Laid = HTMLElement & { __onLayout?: (e: unknown) => void }
    let card = app.screen.fields()[0].parentElement as Laid
    while (!card.__onLayout) card = card.parentElement as Laid
    await act(async () => card.__onLayout!({ nativeEvent: { layout: { x: 0, y: 300, width: 390, height: 200 } } }))
    app.natives.scrolls.length = 0
    await app.type(FIELD, 'oat')
    expect(app.natives.scrolls).toEqual([{ method: 'scrollTo', args: [{ y: 292, animated: true }] }])

    // The keyboard comes up and the list gets shorter.
    let list = card.parentElement as Laid
    while (!list.__onLayout) list = list.parentElement as Laid
    const shrink = () => act(async () => list.__onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 250 } } }))
    await shrink()
    expect(app.natives.scrolls).toHaveLength(2)

    // Once the field has closed, a later change of size leaves the list where the person put it.
    await app.submit(FIELD)
    await shrink()
    expect(app.natives.scrolls).toHaveLength(2)
  })
})
