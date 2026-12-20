import { describe, expect, it } from 'vitest'
import { decideEntry, setupMessage } from './entry'

const on = { labsOn: true, connected: true, storeChosen: true }
describe('Send to Kroger entry point', () => {
  it('is hidden while Labs is off', () => {
    expect(decideEntry({ ...on, labsOn: false, listType: 'shopping' })).toBe('hidden')
  })
  it('is hidden on to-do and other lists', () => {
    expect(decideEntry({ ...on, listType: 'todo' })).toBe('hidden')
    expect(decideEntry({ ...on, listType: 'other' })).toBe('hidden')
    expect(decideEntry({ ...on, listType: 'bogus' })).toBe('hidden')
  })
  it('shows on shopping lists, and on lists made before list types existed', () => {
    expect(decideEntry({ ...on, listType: 'shopping' })).toBe('open')
    expect(decideEntry({ ...on, listType: null })).toBe('open')
  })
  it('sends the user to setup when not connected or no store is chosen', () => {
    expect(decideEntry({ ...on, connected: false, listType: 'shopping' })).toBe('setup')
    expect(decideEntry({ ...on, storeChosen: false, listType: 'shopping' })).toBe('setup')
    expect(setupMessage(false, false)).toMatch(/Connect/)
    expect(setupMessage(true, false)).toMatch(/store/)
  })
})
