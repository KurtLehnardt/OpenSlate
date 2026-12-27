import { describe, expect, it, vi } from 'vitest'
import { createPresentationGate } from '../../screensaver/presented'
import { createCartPageOpener } from './cart-page'
import { CART_HOST_ALLOW_LIST, cartLinkFor } from './links'

describe('opening the cart page (#478)', () => {
  it('shows every allow-listed cart address, unchanged', async () => {
    const show = vi.fn(async (_url: string) => undefined)
    const open = createCartPageOpener(createPresentationGate(), show)
    for (const host of CART_HOST_ALLOW_LIST) await open(`https://${host}/cart`)
    await open(cartLinkFor('SMITHS').url)
    expect(show.mock.calls.map(([url]) => url)).toEqual([...CART_HOST_ALLOW_LIST.map((h) => `https://${h}/cart`), 'https://www.smithsfoodanddrug.com/cart'])
  })

  it.each([
    'https://example.com/cart',
    'http://www.kroger.com/cart',
    'https://www.kroger.com/',
    'https://www.kroger.com/cart?next=https://example.com',
    'x-safari-https://www.kroger.com/cart',
  ])('shows no other address: %s', async (url) => {
    const gate = createPresentationGate()
    const show = vi.fn(async () => undefined)
    await expect(createCartPageOpener(gate, show)(url)).rejects.toThrow('not a cart page address')
    expect(show).not.toHaveBeenCalled()
    expect(gate.isBlocked()).toBe(false)
  })

  it('holds the screensaver off for as long as the page is up', async () => {
    const gate = createPresentationGate()
    let close = () => {}
    const open = createCartPageOpener(gate, () => new Promise<void>((resolve) => (close = resolve)))
    const done = open(cartLinkFor('KROGER').url)
    await Promise.resolve()
    expect(gate.isBlocked()).toBe(true)
    close()
    await done
    expect(gate.isBlocked()).toBe(false)
  })

  it('releases the screensaver when the page cannot be shown', async () => {
    const gate = createPresentationGate()
    const open = createCartPageOpener(gate, async () => {
      throw new Error('no browser')
    })
    await expect(open(cartLinkFor('KROGER').url)).rejects.toThrow('no browser')
    expect(gate.isBlocked()).toBe(false)
  })

  it('takes the screensaver down before the page is shown', async () => {
    const order: string[] = []
    const gate = createPresentationGate({ set: (fn) => fn(), clear: () => {} }, 0)
    gate.setDismissHandler(() => {
      order.push('dismiss')
      gate.overlayHidden()
    })
    gate.overlayShown()
    await createCartPageOpener(gate, async () => void order.push('show'))(cartLinkFor('KROGER').url)
    expect(order).toEqual(['dismiss', 'show'])
  })
})
