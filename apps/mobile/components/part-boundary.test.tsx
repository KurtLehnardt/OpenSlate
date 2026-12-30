// @vitest-environment jsdom
/** The boundary around one part of a screen (#594): what it shows, when it tries again and what it logs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { PartBoundary } from './PartBoundary'
import { mount } from './testing/mount'

const h = { broken: true, renders: 0, watches: 0, retry: null as null | (() => void) }

function Part() {
  h.renders += 1
  if (h.broken) throw new TypeError('the title of Soup with Anna cannot be read')
  return createElement('span', null, 'the part')
}
function Watch({ retry }: { retry: () => void }) {
  h.watches += 1
  h.retry = retry
  return null
}
const show = (props: { fallback?: string; Watch?: typeof Watch } = {}) =>
  mount(
    createElement('div', null, createElement(PartBoundary, { scope: 'today-dinner', ...props, children: createElement(Part) }), createElement('span', null, ' beside'))
  )

let logged: unknown[][]
beforeEach(() => {
  Object.assign(h, { broken: true, renders: 0, watches: 0, retry: null })
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...args) => void logged.push(args))
})
afterEach(() => vi.restoreAllMocks())

const ours = () => logged.filter((args) => String(args[0]).startsWith('[skylite:'))

describe('PartBoundary', () => {
  it('draws the part and nothing else while it works', () => {
    h.broken = false
    const m = show({ fallback: 'Dinner could not be shown.', Watch })
    expect(m.host.innerHTML).toBe('<div><span>the part</span><span> beside</span></div>')
    expect(h.watches).toBe(0)
  })

  it('puts the fallback in the place of a part that fails, and leaves what is beside it', () => {
    const m = show({ fallback: 'Dinner could not be shown.' })
    expect(m.host.textContent).toBe('Dinner could not be shown. beside')
  })

  it('draws nothing when there is no fallback', () => {
    expect(show().host.textContent).toBe(' beside')
  })

  it('logs under its scope without the words of the error', () => {
    show()
    expect(ours()).toHaveLength(1)
    expect(ours()[0]![0]).toBe('[skylite:today-dinner] A part could not be shown (TypeError)')
    expect(JSON.stringify(ours())).not.toMatch(/Soup|Anna|title/)
  })

  it('tries again only when the watcher says so, once each time', () => {
    const m = show({ fallback: 'Dinner could not be shown.', Watch })
    const before = h.renders
    m.rerender(createElement('div', null, createElement(PartBoundary, { scope: 'today-dinner', fallback: 'Dinner could not be shown.', Watch, children: createElement(Part) })))
    expect(h.renders).toBe(before)

    m.act(() => h.retry!())
    expect(h.renders).toBeGreaterThan(before)
    expect(ours()).toHaveLength(2)
    expect(m.host.textContent).toBe('Dinner could not be shown.')

    h.broken = false
    m.act(() => h.retry!())
    expect(m.host.textContent).toBe('the part')
  })
})
