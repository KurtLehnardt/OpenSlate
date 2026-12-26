// @vitest-environment jsdom
/**
 * The picture row of the task form (#247), rendered: closed until it is opened,
 * the grid, the offer from the title, any other emoji, and what VoiceOver
 * hears. Which text is one emoji is covered by lib/task-picture.test.ts.
 */
import { act, createElement, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const said = vi.hoisted(() => [] as string[])
vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (t: string) => void said.push(t) } }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))

const { TaskPictureField } = await import('./TaskPictureField')
const { TASK_PICTURES } = await import('../../lib/task-picture')

const changes: (string | null)[] = []
function Form({ initial, title }: { initial: string | null; title: string }) {
  const [value, setValue] = useState(initial)
  return createElement(TaskPictureField, {
    value,
    title,
    onChange: (next: string | null) => {
      changes.push(next)
      setValue(next)
    },
  })
}

function render(initial: string | null = null, title = '') {
  const m = mount(createElement(Form, { initial, title }))
  const labelled = (label: string) => Array.from(m.host.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)
  const press = async (label: string) => {
    const el = labelled(label)
    if (!el) throw new Error(`nothing labelled ${label}`)
    await act(async () => el.click())
  }
  const type = async (text: string) => {
    const input = m.host.querySelector<HTMLInputElement>('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const radios = () => Array.from(m.host.querySelectorAll<HTMLElement>('[role="radio"]'))
  return { m, labelled, press, type, radios, text: () => m.host.textContent ?? '' }
}

beforeEach(() => {
  changes.length = 0
  said.length = 0
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('the picture row', () => {
  it('is one line until it is opened; then every picture is a named radio button of at least 44 points', async () => {
    const { press, radios, m } = render()
    expect(radios()).toEqual([])
    await press('Add a picture')
    expect(radios().map((r) => r.getAttribute('aria-label'))).toEqual(TASK_PICTURES.map((o) => o.name))
    for (const el of Array.from(m.host.querySelectorAll<HTMLElement>('[role="radio"], [role="button"]'))) {
      const style = JSON.parse(el.getAttribute('data-style') ?? '{}') as { minHeight?: number }
      expect(style.minHeight, el.getAttribute('aria-label') ?? '').toBeGreaterThanOrEqual(44)
    }
  })

  it('choosing one saves it, closes the grid and tells VoiceOver; opened again, that one is checked', async () => {
    const { press, radios, labelled } = render()
    await press('Add a picture')
    await press('Toothbrush')
    expect(changes).toEqual(['🪥'])
    expect(said).toEqual(['Picture: Toothbrush'])
    expect(radios()).toEqual([])
    expect(labelled('Picture: Toothbrush. Change picture')).toBeDefined()
    await press('Picture: Toothbrush. Change picture')
    expect(radios().filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.getAttribute('aria-label'))).toEqual(['Toothbrush'])
  })

  it('Remove takes the picture away', async () => {
    const { press, labelled } = render('🪥')
    await press('Remove picture')
    expect(changes).toEqual([null])
    expect(labelled('Remove picture')).toBeUndefined()
    expect(labelled('Add a picture')).toBeDefined()
  })
})

describe('the offer from the title', () => {
  it('is only offered: nothing changes until it is tapped', async () => {
    const { press, labelled } = render(null, 'Feed the dog')
    expect(changes).toEqual([])
    expect(labelled('Use suggested picture: Dog')).toBeDefined()
    await press('Use suggested picture: Dog')
    expect(changes).toEqual(['🐶'])
    expect(labelled('Use suggested picture: Dog')).toBeUndefined()
  })

  it('is not made when there is a picture already, or when the title fits none', () => {
    expect(render('🦖', 'Feed the dog').labelled('Use suggested picture: Dog')).toBeUndefined()
    expect(render(null, 'Call Grandma').text()).not.toContain('Use')
  })
})

describe('any other emoji', () => {
  it('takes one emoji whole; another one replaces it; clearing the field removes it', async () => {
    const { press, type, m } = render()
    await press('Add a picture')
    await type('🦖')
    await type('🦖👨🏽‍👩🏽‍👧🏽‍👦🏽')
    expect(changes).toEqual(['🦖', '👨🏽‍👩🏽‍👧🏽‍👦🏽'])
    expect(m.host.querySelector('input')!.value).toBe('👨🏽‍👩🏽‍👧🏽‍👦🏽')
    await type('')
    expect(changes.at(-1)).toBeNull()
  })

  it('letters change nothing and say where the emoji are', async () => {
    const { press, type, text, m } = render('🪥')
    await press('Picture: Toothbrush. Change picture')
    expect(m.host.querySelector('input')!.value).toBe('')
    await type('dog')
    expect(changes).toEqual([])
    expect(text()).toContain('That is not an emoji')
    await type('🦖')
    expect(changes).toEqual(['🦖'])
    expect(text()).not.toContain('That is not an emoji')
  })
})
