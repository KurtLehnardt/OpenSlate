/**
 * Sending a shopping list to the Kroger cart (issue #412): the result is shown in the bottom bar and
 * the button there turns from "Add" into "View Kroger cart", in the same place. Kroger is a fake route;
 * nothing here reaches the network.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { SECURE_KEYS } from '../../lib/db/kv'
import { APP_TOKEN_RESPONSE, PRODUCTS_RESPONSE } from '../../lib/grocery/kroger/testing/fixtures'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const CART_URL = 'https://www.smithsfoodanddrug.com/cart'
const ADD = 'Add 1 to Kroger cart'
const VIEW = 'View Kroger cart'

const seed: SeedFn = async (ctx) => {
  await seedHousehold(ctx)
  // Imported here so they come from the same module graph as the seeding.
  const { setKrogerLabs } = await import('../../lib/grocery/kroger/labs')
  const { saveStore } = await import('../../lib/grocery/kroger/store')
  const household = await ctx.repos.households.get()
  await ctx.repos.lists.create({ id: 'shop', household_id: household!.id, name: 'Groceries', list_type: 'shopping' })
  await ctx.repos.listItems.create({ list_id: 'shop', text: 'whole milk' })
  await setKrogerLabs(ctx.driver, true)
  await saveStore(ctx.driver, { locationId: '01400376', name: 'Test Store', chain: 'SMITHS', chainChecked: true })
}

const seedTwo: SeedFn = async (ctx) => {
  await seed(ctx)
  await ctx.repos.listItems.create({ list_id: 'shop', text: 'wheat bread' })
  const household = await ctx.repos.households.get()
  await ctx.repos.lists.create({ id: 'party', household_id: household!.id, name: 'Party', list_type: 'shopping' })
  await ctx.repos.listItems.create({ list_id: 'party', text: 'paper plates' })
}

const SEND = '/grocery/kroger-send?listId=shop'
const OTHER = '/grocery/kroger-send?listId=party'
const ONE_BY_ONE = 'Send items one at a time'

/** The include buttons of the products not yet included, row by row, three to a row. */
const offered = (app: App) => app.screen.getAllPressable(/Double tap to include/)

/**
 * The app on the send screen, one product included for each list item (different ones). `puts` holds each
 * cart add until the test answers it.
 */
async function onSendScreen(opts: RenderAppOptions & { two?: boolean } = {}) {
  const app = await renderApp({ seed: opts.two ? seedTwo : seed, ...opts })
  const puts: Array<(status: number) => void> = []
  app.natives.fetchRoutes.push(({ url, method }) => {
    if (method === 'PUT' && url.endsWith('/v1/cart/add')) return new Promise<Response>((resolve) => puts.push((status) => resolve(new Response(null, { status }))))
    if (url.endsWith('/v1/connect/oauth2/token')) return new Response(JSON.stringify(APP_TOKEN_RESPONSE), { status: 200 })
    if (url.includes('/v1/products?')) return new Response(JSON.stringify(PRODUCTS_RESPONSE), { status: 200 })
    return undefined
  })
  const keychain = app.natives.keychain
  keychain.set(SECURE_KEYS.krogerClientId, 'fake-client-id')
  keychain.set(SECURE_KEYS.krogerClientSecret, 'fake-client-secret')
  keychain.set(SECURE_KEYS.krogerAccessToken, 'fake-access-token')
  keychain.set(SECURE_KEYS.krogerRefreshToken, 'fake-refresh-token')
  keychain.set(SECURE_KEYS.krogerExpiresAt, String(Date.now() + 24 * 3_600_000))
  await app.navigate(SEND)
  await app.press(`Search Kroger for ${opts.two ? '2 items' : '1 item'}`)
  await app.press(offered(app)[0])
  // The first row has two left to offer (0 and 1); the next one is the second row's first, a different product.
  if (opts.two) await app.press(offered(app)[2])
  return { app, puts }
}

async function answer(app: App, put: (status: number) => void, status: number) {
  await act(async () => put(status))
  await app.waitForIdle()
}

/** Both items: the batch is refused, then they are sent one at a time, up to the first line's PUT. */
async function oneAtATime() {
  const { app, puts } = await onSendScreen({ two: true })
  app.allowConsoleError(/kroger-cart-add\] Cart add failed: HTTP 400 \(bad_request\) after \d+ ms/)
  await app.press('Add 2 to Kroger cart')
  await app.answerAlert('Add to my Kroger cart')
  await answer(app, puts[0], 400)
  await app.press(ONE_BY_ONE)
  await app.answerAlert('Add one at a time')
  return { app, puts }
}

/** Search again after the rows were wiped, and include a product for each item, as before adding again. */
async function searchAndIncludeAgain(app: App) {
  await app.press('Search Kroger for 2 items')
  await app.press(offered(app)[0])
  await app.press(offered(app)[2])
}

/** No button on screen adds to the cart, or it is disabled. */
function cannotAdd(app: App) {
  const adds = app.screen.getAllPressable(/^Add \d+ to Kroger cart$|^Add to Kroger cart\.|^Send items one at a time$/)
  expect(adds.filter((b) => b.getAttribute('aria-disabled') !== 'true')).toEqual([])
}

const styleOf = (el: HTMLElement) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

async function add(app: App) {
  await app.press(ADD)
  await app.answerAlert('Add to my Kroger cart')
}

/** The lowest button on screen: the bar's primary button, which must not move. */
const lowest = (app: App) => app.screen.buttons().at(-1)

async function appState(app: App, state: 'active' | 'inactive' | 'background') {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

describe('the Kroger send screen', () => {
  it.each(['ipad', 'iphone'] as const)('turns Add into View cart where it was, after a confirmed add, and sends once (%s)', async (device) => {
    const { app, puts } = await onSendScreen({ device })
    expect(lowest(app)).toBe(ADD)
    await add(app)

    expect(app.screen.text()).toContain('Adding 1 item to your Kroger cart. This can take a minute or more. Keep OpenSlate open.')
    expect(lowest(app)).toBe('Adding to Kroger cart')
    await expect(app.press('Adding to Kroger cart')).rejects.toThrow(/disabled/)

    await act(async () => puts[0](204))
    await app.waitForIdle()
    expect(app.screen.text()).toContain('Added 1 item to your Kroger cart.')
    expect(app.screen.text()).toContain('Nothing has been bought.')
    expect(app.natives.announcements.at(-1)).toContain('Added 1 item to your Kroger cart.')
    expect(lowest(app)).toBe(VIEW)
    expect(app.screen.queryByLabel(ADD)).toBeNull()
    expect(app.screen.getAllPressable(/cart$/)).toHaveLength(1)
    expect(app.screen.queryByLabel('Done')).not.toBeNull()

    await app.press(VIEW)
    // In the app's own browser view: an address handed to iOS opens the store's app instead (#478).
    expect(app.natives.inAppUrls).toEqual([CART_URL])
    expect(app.natives.openedUrls).toEqual([])
    // The person may leave the app from there; the result is still there on the way back, and nothing was sent again.
    await appState(app, 'background')
    await appState(app, 'active')
    expect(lowest(app)).toBe(VIEW)
    expect(app.screen.text()).toContain('Added 1 item to your Kroger cart.')
    expect(puts).toHaveLength(1)
  })

  it('says Kroger did not answer in time, offers View cart, and adds again only after the acknowledgement', async () => {
    const { app, puts } = await onSendScreen()
    app.allowConsoleError(/kroger-cart-add\] Cart add failed: timeout after \d+ ms/)
    await add(app)
    await app.advance(15_000)
    expect(app.screen.text()).toContain('Adding 1 item')
    await app.advance(45_000)

    expect(app.screen.text()).toContain('Kroger did not confirm')
    expect(app.screen.text()).toContain('Kroger did not answer in time. Your item is probably in the cart. Check your Kroger cart before adding again.')
    expect(app.screen.text()).not.toContain('Added 1')
    expect(app.natives.announcements.at(-1)).toContain('Kroger did not answer in time.')
    expect(lowest(app)).toBe(VIEW)
    expect(app.screen.queryByLabel(ADD)).toBeNull()
    await app.press(VIEW)
    expect(app.natives.inAppUrls).toEqual([CART_URL])
    expect(app.natives.openedUrls).toEqual([])
    await app.advance(120_000)
    expect(puts).toHaveLength(1)

    await app.press('I checked my Kroger cart')
    expect(lowest(app)).toBe(ADD)
    await app.press(ADD)
    expect(puts).toHaveLength(1)
    await app.answerAlert('Cancel')
    expect(puts).toHaveLength(1)
  })

  it('keeps the bar, the send and its result through a brief inactive state and the background', async () => {
    const { app, puts } = await onSendScreen()
    app.allowConsoleError(/kroger-cart-add\] Cart add failed: HTTP 503 \(server\) after \d+ ms/)
    await add(app)
    await appState(app, 'inactive')
    await appState(app, 'active')
    expect(app.screen.text()).toContain('Adding 1 item to your Kroger cart.')
    expect(lowest(app)).toBe('Adding to Kroger cart')
    await expect(app.press('Adding to Kroger cart')).rejects.toThrow(/disabled/)

    await appState(app, 'background')
    await act(async () => puts[0](503))
    await app.waitForIdle()
    await appState(app, 'active')
    expect(app.screen.text()).toContain('Kroger had a server error (503) and did not confirm. Your item is possibly in the cart.')
    expect(lowest(app)).toBe(VIEW)
    expect(puts).toHaveLength(1)
  })

  const PARTLY = 'Added 1 of 2 items to your Kroger cart.'
  const CHECK = 'The list shows all of them again, so check your Kroger cart before adding more.'

  it('never adds again without the check after a partly added send: View cart, leave the app, come back', async () => {
    const { app, puts } = await oneAtATime()
    await answer(app, puts[1], 201)
    await answer(app, puts[2], 400)
    expect(app.screen.text()).toContain('Kroger did not accept the items marked below.')
    expect(lowest(app)).toBe(VIEW)

    await app.press(VIEW)
    await appState(app, 'background')
    await appState(app, 'active')
    expect(app.screen.text()).toContain(PARTLY)
    expect(app.screen.text()).toContain(CHECK)
    expect(app.screen.text()).not.toContain('marked below')
    await searchAndIncludeAgain(app)
    expect(app.screen.text()).toContain(PARTLY)
    cannotAdd(app)

    // Leaving the screen and opening it again does not end it either.
    await app.press('Back')
    await app.navigate(SEND)
    expect(app.screen.text()).toContain(PARTLY)
    await searchAndIncludeAgain(app)
    cannotAdd(app)
    expect(puts).toHaveLength(3)

    await app.press('I checked my Kroger cart')
    expect(lowest(app)).toBe('Add 2 to Kroger cart')
    await app.press('Add 2 to Kroger cart')
    await app.answerAlert('Cancel')
  })

  it('leaving and reopening after a partly added send is blocked without the app ever leaving the front', async () => {
    const { app, puts } = await oneAtATime()
    await answer(app, puts[1], 201)
    await answer(app, puts[2], 400)
    await app.press('Back')
    await app.navigate(SEND)
    await searchAndIncludeAgain(app)
    expect(app.screen.text()).toContain(PARTLY)
    cannotAdd(app)
  })

  it('sends no further item once the app is in the background, and says so', async () => {
    const { app, puts } = await oneAtATime()
    await appState(app, 'background')
    await answer(app, puts[1], 201)
    await appState(app, 'active')
    expect(puts).toHaveLength(2)
    expect(app.screen.text()).toContain(PARTLY)
    expect(app.screen.text()).toContain('Sending stopped because OpenSlate went to the background. 1 was not sent.')
    cannotAdd(app)
  })

  it('blocks again when rows that left an added item out return after the check', async () => {
    const { app, puts } = await oneAtATime()
    app.allowConsoleError(/kroger-cart-add\] Cart add failed: HTTP 500 \(server\) after \d+ ms \(sent\)/)
    await answer(app, puts[1], 201)
    await answer(app, puts[2], 500)
    await app.press('I checked my Kroger cart')
    await appState(app, 'inactive') // Control Center
    await appState(app, 'active')
    expect(app.screen.text()).toContain(PARTLY)
    await searchAndIncludeAgain(app)
    cannotAdd(app)

    await app.press('I checked my Kroger cart')
    await appState(app, 'inactive')
    await appState(app, 'active')
    expect(app.screen.text()).not.toContain('Added 1 of 2')
    await searchAndIncludeAgain(app)
    expect(lowest(app)).toBe('Add 2 to Kroger cart')
    await app.press('Add 2 to Kroger cart')
    await app.answerAlert('Cancel')
  })

  it('blocks again on a screen opened again after a check made with only the rest listed', async () => {
    const { app, puts } = await oneAtATime()
    app.allowConsoleError(/kroger-cart-add\] Cart add failed: HTTP 500 \(server\) after \d+ ms \(sent\)/)
    await answer(app, puts[1], 201)
    await answer(app, puts[2], 500)
    await app.press('I checked my Kroger cart')
    await app.press('Back')
    await app.navigate(SEND)
    expect(app.screen.text()).toContain(PARTLY)
    await searchAndIncludeAgain(app)
    cannotAdd(app)
  })

  it('only blocks on another list: no counts there, and its rows stay', async () => {
    const { app, puts } = await oneAtATime()
    await answer(app, puts[1], 201)
    await answer(app, puts[2], 400)
    await app.press('Back')
    await app.navigate(OTHER)
    expect(app.screen.text()).toContain('paper plates')
    expect(app.screen.text()).toContain('Kroger may already have items from an earlier send.')
    expect(app.screen.text()).not.toContain('Added 1')
    await app.press('I checked my Kroger cart')
    expect(app.screen.text()).not.toContain('earlier send')
  })

  it('keeps the rows of another list when a send ends while it is open', async () => {
    const { app, puts } = await onSendScreen({ two: true })
    await app.press('Add 2 to Kroger cart')
    await app.answerAlert('Add to my Kroger cart')
    await app.navigate(OTHER)
    await answer(app, puts[0], 204)
    expect(app.screen.text()).toContain('paper plates')
    expect(app.screen.text()).not.toContain('to your Kroger cart.')
  })

  it('goes on to the next item through a brief inactive state', async () => {
    const { app, puts } = await oneAtATime()
    await appState(app, 'inactive')
    await answer(app, puts[1], 201)
    expect(puts).toHaveLength(3)
    await answer(app, puts[2], 201)
    expect(app.screen.text()).toContain('Added 2 items to your Kroger cart.')
  })

  it('speaks the progress of a one-at-a-time send once, not for each item', async () => {
    const { app, puts } = await oneAtATime()
    const adding = () => app.natives.announcements.filter((a) => a.startsWith('Adding')).length
    const before = adding() - 1
    expect(app.screen.text()).toContain('Adding item 1 of 2')
    await answer(app, puts[1], 201)
    expect(app.screen.text()).toContain('Adding item 2 of 2')
    expect(adding() - before).toBe(1)
    await answer(app, puts[2], 201)
    expect(app.screen.text()).toContain('Added 2 items to your Kroger cart.')
  })

  it('drops the products from the screen when the app leaves the front', async () => {
    const { app } = await onSendScreen()
    expect(offered(app).length).toBeGreaterThan(0)
    await appState(app, 'inactive')
    expect(app.screen.queryByLabel(/Double tap to (include|leave out)/)).toBeNull()
    expect(app.screen.text()).toContain('Not searched yet.')
  })

  it('turns off Back and the swipe back while sending', async () => {
    const { app, puts } = await onSendScreen()
    const header = () => app.screen.getByTestId('stack-header')
    expect(app.screen.queryByLabel('Back')).not.toBeNull()
    expect(header().getAttribute('data-value')).toBeNull()
    await add(app)
    expect(app.screen.queryByLabel('Back')).toBeNull()
    expect(header().getAttribute('data-value')).toBe('no swipe back')
    await answer(app, puts[0], 204)
    expect(app.screen.queryByLabel('Back')).not.toBeNull()
    expect(header().getAttribute('data-value')).toBeNull()
  })

  it('shows the result on a screen opened while another one was sending', async () => {
    const { app, puts } = await onSendScreen()
    await add(app)
    await app.navigate(SEND)
    expect(app.screen.text()).toContain('Adding your items to your Kroger cart.')
    await answer(app, puts[0], 204)
    expect(app.screen.text()).toContain('Added 1 item to your Kroger cart.')
    expect(lowest(app)).toBe(VIEW)
    expect(app.screen.queryByLabel(/Double tap to include/)).toBeNull()
  })

  it('lets only the result text give way when the screen is short, and keeps the store note with it', async () => {
    const { app, puts } = await onSendScreen({ device: 'iphone' })
    app.allowConsoleError(/kroger-cart-add/)
    await add(app)
    await answer(app, puts[0], 500)
    for (const id of ['cart-bar', 'cart-bar-content', 'cart-bar-result']) expect(styleOf(app.screen.getByTestId(id))).toMatchObject({ flexShrink: 1 })
    for (const label of [VIEW, 'I checked my Kroger cart']) expect(styleOf(app.screen.getByLabel(label))).toMatchObject({ flexShrink: 0 })
    const result = app.screen.getByTestId('cart-bar-result')
    expect(result.textContent).toContain('site (smithsfoodanddrug.com)')
    expect(app.screen.getAllByText(/site \(smithsfoodanddrug\.com\)/)).toHaveLength(1)
  })
})

describe('a list with sections (#250)', () => {
  it('sends the items of every section in the order the list shows them, and never a section', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seed(ctx)
        const { listItems, listSections } = ctx.repos
        const dairy = await listSections.create({ list_id: 'shop', name: 'Dairy' })
        const bakery = await listSections.create({ list_id: 'shop', name: 'Bakery' })
        await listItems.create({ list_id: 'shop', text: 'wheat bread', section_id: bakery.id })
        await listItems.create({ list_id: 'shop', text: 'butter', section_id: dairy.id })
      },
    })
    app.natives.keychain.set(SECURE_KEYS.krogerClientId, 'fake-client-id')
    app.natives.keychain.set(SECURE_KEYS.krogerClientSecret, 'fake-client-secret')
    app.natives.keychain.set(SECURE_KEYS.krogerAccessToken, 'fake-access-token')
    app.natives.keychain.set(SECURE_KEYS.krogerRefreshToken, 'fake-refresh-token')
    app.natives.keychain.set(SECURE_KEYS.krogerExpiresAt, String(Date.now() + 24 * 3_600_000))
    await app.navigate(SEND)
    expect(app.screen.getByLabel('Search Kroger for 3 items')).toBeTruthy()
    const text = app.screen.text()
    expect(['whole milk', 'butter', 'wheat bread'].map((t) => text.indexOf(t))).toEqual([...['whole milk', 'butter', 'wheat bread'].map((t) => text.indexOf(t))].sort((a, b) => a - b))
    expect(text).toContain('butter')
    expect(text).not.toMatch(/Dairy|Bakery/)
  })
})
