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

/** The app on the send screen, one product included. `puts` holds each cart add until the test answers it. */
async function onSendScreen(opts: RenderAppOptions = {}) {
  const app = await renderApp({ seed, ...opts })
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
  await app.navigate('/grocery/kroger-send?listId=shop')
  await app.press('Search Kroger for 1 item')
  await app.press(app.screen.getAllPressable(/Double tap to include/)[0])
  return { app, puts }
}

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

    expect(app.screen.text()).toContain('Adding 1 item to your Kroger cart. This can take up to a minute. Keep OpenSlate open.')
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
    expect(app.natives.openedUrls).toEqual([CART_URL])
    // Opening the cart leaves the app; the result is still there on the way back, and nothing was sent again.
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
    expect(app.natives.openedUrls).toEqual([CART_URL])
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
})
