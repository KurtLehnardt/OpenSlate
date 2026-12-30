// @vitest-environment jsdom
/** The long text field: a short preview on the page that cannot scroll, and an editor with Cancel and Save. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, useState, type ReactNode } from 'react'
import { mount } from '../testing/mount'
import { accessibilityEscape, layout, textLayout } from '../testing/rn-dom-mock'

const alerts = vi.hoisted(() => [] as { title: string; buttons: { text: string; onPress?: () => void }[] }[])

vi.mock('react-native', async () => {
  const { createElement: h } = await import('react')
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    KeyboardAvoidingView: reactNativeMock.View,
    Alert: { alert: (title: string, _message: string, buttons: { text: string; onPress?: () => void }[]) => void alerts.push({ title, buttons }) },
    // Multiline, with what decides whether the keyboard comes up.
    TextInput: (props: Record<string, unknown>) =>
      h('textarea', {
        'aria-label': props.accessibilityLabel as string,
        'data-autofocus': String(props.autoFocus),
        placeholder: props.placeholder as string,
        value: props.value as string,
        onChange: (e: { target: { value: string } }) => (props.onChangeText as (t: string) => void)(e.target.value),
      }),
  }
})
vi.mock('react-native-safe-area-context', async () => {
  const { createElement: h } = await import('react')
  const { View } = (await import('../testing/rn-dom-mock')).reactNativeMock
  return { SafeAreaView: (props: Record<string, unknown>) => h(View, { ...props, testID: 'safe-area' }) }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
  useAppTheme: () => ({ accent: 'a', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))

const { LongTextField, PREVIEW_LINES } = await import('./LongTextField')

const LONG = Array.from({ length: 40 }, (_, i) => `step ${i + 1}`).join('\n')

let setOutside: (text: string) => void = () => {}
const onChange = vi.fn()

function Field({ initial, disabled }: { initial: string; disabled?: boolean }): ReactNode {
  const [value, setValue] = useState(initial)
  setOutside = setValue
  return createElement(LongTextField, {
    label: 'Steps, one per line',
    title: 'Steps',
    value,
    disabled,
    placeholder: 'Tap to paste',
    onChange: (text: string) => {
      onChange(text)
      setValue(text)
    },
  })
}

function render(initial = 'one\ntwo', disabled?: boolean) {
  const m = mount(createElement(Field, { initial, disabled }))
  const get = (selector: string) => m.host.querySelector<HTMLElement>(selector)
  const preview = () => get('[aria-label="Steps, one per line"][role="button"]')!
  const editor = () => get('textarea') as HTMLTextAreaElement | null
  const click = (el: HTMLElement) => void m.act(() => el.click())
  const type = (text: string) =>
    void m.act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor(), text)
      editor()!.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const button = (label: string) => get(`[aria-label="${label}"]`)!
  const answer = (label: string) => void m.act(() => alerts.pop()!.buttons.find((b) => b.text === label)!.onPress?.())
  const value = () => preview().getAttribute('data-value') ?? ''
  return { ...m, get, preview, editor, click, type, button, answer, value }
}

afterEach(() => {
  alerts.length = 0
  onChange.mockClear()
  document.body.innerHTML = ''
})

describe('LongTextField on the page', () => {
  it('is one button that shows a few lines and holds nothing that scrolls', () => {
    const f = render(LONG)
    expect(f.editor()).toBeNull()
    expect(f.host.querySelector('input,textarea')).toBeNull()
    expect(f.preview().querySelector('span')!.getAttribute('data-lines')).toBe(String(PREVIEW_LINES))
    expect(f.host.querySelectorAll('[role="button"]')).toHaveLength(1)
    expect(f.value()).toBe(LONG)
  })

  it('says that there is more text, and offers to expand it', () => {
    const f = render(LONG)
    expect(f.preview().textContent).toContain('More text')
    expect(f.preview().textContent).toContain('Expand')
  })

  it('offers Edit for a short text', () => {
    const f = render('one\ntwo')
    expect(f.preview().textContent).not.toContain('More text')
    expect(f.preview().textContent).toContain('Edit')
  })

  it('goes by the lines of the layout once they are known, so one long paragraph also counts', () => {
    const f = render('a very long paragraph')
    void f.act(() => layout(f.preview().querySelector<HTMLElement>('span')!.parentElement!, 300, 100))
    const copy = f.preview().querySelectorAll<HTMLElement>('span')[1]
    expect(copy.getAttribute('data-lines')).toBe(String(PREVIEW_LINES + 1))
    void f.act(() => textLayout(copy, PREVIEW_LINES + 1))
    expect(f.preview().textContent).toContain('Expand')
    void f.act(() => textLayout(copy, PREVIEW_LINES))
    expect(f.preview().textContent).not.toContain('More text')
  })

  it('does not open while it is disabled', () => {
    const f = render('one', true)
    f.click(f.preview())
    expect(f.editor()).toBeNull()
  })
})

describe('the editor', () => {
  it('opens on a tap with the whole text, without the keyboard over a text that is to be read', () => {
    const f = render(LONG)
    f.click(f.preview())
    expect(f.editor()!.value).toBe(LONG)
    expect(f.editor()!.getAttribute('data-autofocus')).toBe('false')
    expect(Array.from(f.host.querySelectorAll('[data-modal] [role="button"], [data-modal] [role="header"]'), (e) => e.textContent)).toEqual(['Cancel', 'Steps', 'Save'])
  })

  it('opens an empty box with the keyboard', () => {
    const f = render('')
    expect(f.preview().textContent).toContain('Tap to paste')
    f.click(f.preview())
    expect(f.editor()!.getAttribute('data-autofocus')).toBe('true')
  })

  it('puts the text into the form on Save and closes', () => {
    const f = render()
    f.click(f.preview())
    f.type('one\ntwo\nthree')
    expect(onChange).not.toHaveBeenCalled()
    f.click(f.button('Save'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('one\ntwo\nthree')
    expect(f.editor()).toBeNull()
    expect(f.value()).toBe('one\ntwo\nthree')
  })

  it('closes at once on Cancel when nothing was changed', () => {
    const f = render()
    f.click(f.preview())
    f.click(f.button('Cancel'))
    expect(alerts).toEqual([])
    expect(f.editor()).toBeNull()
  })

  it('asks on Cancel when something was changed, and drops it only on Discard', () => {
    const f = render()
    f.click(f.preview())
    f.type('typed')
    f.click(f.button('Cancel'))
    expect(alerts.at(-1)!.title).toBe('Discard changes?')
    f.answer('Keep editing')
    expect(f.editor()!.value).toBe('typed')

    f.click(f.button('Cancel'))
    f.answer('Discard')
    expect(f.editor()).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(f.value()).toBe('one\ntwo')
  })

  it('asks the same on the VoiceOver escape gesture', () => {
    const f = render()
    f.click(f.preview())
    f.type('typed')
    const header = f.button('Cancel').parentElement!
    void f.act(() => accessibilityEscape(header))
    expect(alerts.pop()!.title).toBe('Discard changes?')
    void f.act(() => accessibilityEscape(f.editor()!.parentElement!))
    expect(alerts.pop()!.title).toBe('Discard changes?')
  })

  it('keeps the text above the keyboard: the offset is the measured top of the view the keyboard view sits in', () => {
    const f = render()
    f.click(f.preview())
    const keyboardView = f.editor()!.parentElement!
    const parent = keyboardView.parentElement!
    // A view in between would start below the top inset, and the keyboard view would come up that much short.
    expect(parent.getAttribute('data-testid')).toBe('safe-area')
    expect(keyboardView.contains(f.button('Save'))).toBe(false)
    expect(keyboardView.getAttribute('data-keyboard-offset')).toBe('0')

    Object.assign(parent, { measureInWindow: (report: (x: number, y: number) => void) => report(0, 20) })
    void f.act(() => layout(parent, 390, 800))
    expect(keyboardView.getAttribute('data-keyboard-offset')).toBe('20')
  })

  it('shows a text that arrives while nothing has been typed, and Save keeps it', () => {
    const f = render()
    f.click(f.preview())
    void f.act(() => setOutside('read from a photo'))
    expect(f.editor()!.value).toBe('read from a photo')
    f.click(f.button('Save'))
    expect(onChange).not.toHaveBeenCalled()
    expect(f.value()).toBe('read from a photo')
  })

  it('keeps what is being typed when the text changes underneath, and asks before it replaces that', () => {
    const f = render()
    f.click(f.preview())
    f.type('typed')
    void f.act(() => setOutside('from elsewhere'))
    expect(f.editor()!.value).toBe('typed')

    f.click(f.button('Save'))
    expect(alerts.at(-1)!.title).toBe('Replace the new text?')
    f.answer('Keep editing')
    expect(onChange).not.toHaveBeenCalled()
    expect(f.editor()!.value).toBe('typed')

    f.click(f.button('Save'))
    f.answer('Replace')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('typed')
    expect(f.value()).toBe('typed')
  })
})
