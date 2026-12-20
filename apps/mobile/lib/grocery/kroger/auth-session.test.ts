import { describe, expect, it } from 'vitest'
import { createPresentationGate } from '../../screensaver/presented'
import { gatedOpenAuth } from './auth-session'

const timers = { set: (fn: () => void) => (fn(), 0), clear: () => undefined }

describe('the Kroger sign-in sheet and the screensaver', () => {
  it('blocks the screensaver while the sheet is open and releases it after a sign-in', async () => {
    const gate = createPresentationGate(timers)
    let during = -1
    const open = gatedOpenAuth(gate, async () => {
      during = gate.registeredCount()
      expect(gate.isBlocked()).toBe(true)
      return 'skylite://kroger/callback?code=c'
    })
    await expect(open('https://example.test', 'skylite')).resolves.toBe('skylite://kroger/callback?code=c')
    expect(during).toBe(1)
    expect(gate.isBlocked()).toBe(false)
    expect(gate.registeredCount()).toBe(0)
  })

  it('releases when the user cancels (the sheet resolves null)', async () => {
    const gate = createPresentationGate(timers)
    await expect(gatedOpenAuth(gate, async () => null)('u', 's')).resolves.toBeNull()
    expect(gate.isBlocked()).toBe(false)
  })

  it('releases when opening the sheet throws, and passes the error on', async () => {
    const gate = createPresentationGate(timers)
    const open = gatedOpenAuth(gate, async () => {
      throw new Error('no sheet')
    })
    await expect(open('u', 's')).rejects.toThrow('no sheet')
    expect(gate.isBlocked()).toBe(false)
    expect(gate.registeredCount()).toBe(0)
  })

  it('registers before the sheet opens, not after', async () => {
    const gate = createPresentationGate(timers)
    const order: string[] = []
    gate.subscribe(() => order.push(gate.isBlocked() ? 'blocked' : 'unblocked'))
    await gatedOpenAuth(gate, async () => {
      order.push('open')
      return null
    })('u', 's')
    expect(order).toEqual(['blocked', 'open', 'unblocked'])
  })

  it('takes the screensaver overlay down first when it is up, then opens the sheet', async () => {
    const gate = createPresentationGate(timers)
    gate.overlayShown()
    let dismissed = 0
    gate.setDismissHandler(() => {
      dismissed++
      gate.overlayHidden()
      gate.overlayDismissed()
    })
    let opened = false
    await gatedOpenAuth(gate, async () => ((opened = true), null))('u', 's')
    expect(dismissed).toBe(1)
    expect(opened).toBe(true)
    expect(gate.isBlocked()).toBe(false)
  })
})
