import { describe, expect, it, vi } from 'vitest'
import { watchDialogs } from './open-dialogs'

type Button = { text?: string; style?: string; onPress?: (value?: string) => unknown }

function setup() {
  const alerts: { args: unknown[]; buttons: Button[] }[] = []
  const sheets: ((index: number) => unknown)[] = []
  const alert = (...args: unknown[]) => void alerts.push({ args, buttons: args[2] as Button[] })
  const showActionSheetWithOptions = (_options: unknown, callback: (index: number) => unknown) => void sheets.push(callback)
  const apis = { Alert: { alert }, ActionSheetIOS: { showActionSheetWithOptions } }
  const watch = watchDialogs(apis)
  return { apis: apis as unknown as { Alert: { alert: (...a: unknown[]) => void }; ActionSheetIOS: typeof apis.ActionSheetIOS }, alert, alerts, sheets, watch }
}

describe('watchDialogs', () => {
  it('an alert is open until a button is pressed, and its button does what it did', () => {
    const { apis, alerts, watch } = setup()
    const remove = vi.fn(() => 'removed')
    apis.Alert.alert('Delete List', 'Sure?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: remove }], { cancelable: true })
    expect(watch.isOpen()).toBe(true)
    expect(alerts[0].args.slice(0, 2)).toEqual(['Delete List', 'Sure?'])
    expect(alerts[0].args[3]).toEqual({ cancelable: true })
    expect(alerts[0].buttons.map(({ text, style }) => [text, style])).toEqual([['Cancel', 'cancel'], ['Delete', 'destructive']])
    expect(alerts[0].buttons[1].onPress!('x')).toBe('removed')
    expect(remove).toHaveBeenCalledExactlyOnceWith('x')
    expect(watch.isOpen()).toBe(false)
  })

  it('an alert without buttons keeps the "OK" of iOS: its one button has no text', () => {
    const { apis, alerts, watch } = setup()
    apis.Alert.alert('Could not save')
    apis.Alert.alert('Could not save', 'Why', [])
    for (const { buttons } of alerts) {
      expect(buttons).toHaveLength(1)
      expect(buttons[0].text).toBeUndefined()
      expect(watch.isOpen()).toBe(true)
      buttons[0].onPress!()
    }
    expect(watch.isOpen()).toBe(false)
  })

  it('an alert opened by the button of another one is open', () => {
    const { apis, alerts, watch } = setup()
    apis.Alert.alert('One', '', [{ text: 'Next', onPress: () => apis.Alert.alert('Two') }])
    alerts[0].buttons[0].onPress!()
    expect(watch.isOpen()).toBe(true)
  })

  it('an action sheet is open until it answers', () => {
    const { apis, sheets, watch } = setup()
    const picked = vi.fn()
    apis.ActionSheetIOS.showActionSheetWithOptions({}, picked)
    expect(watch.isOpen()).toBe(true)
    sheets[0](2)
    expect(picked).toHaveBeenCalledExactlyOnceWith(2)
    expect(watch.isOpen()).toBe(false)
  })

  it('a touch that reaches the app says that none is open', () => {
    const { apis, watch } = setup()
    apis.ActionSheetIOS.showActionSheetWithOptions({}, () => {})
    watch.touched()
    expect(watch.isOpen()).toBe(false)
  })

  it('stop() puts the real functions back', () => {
    const { apis, alert, watch } = setup()
    expect(apis.Alert.alert).not.toBe(alert)
    watch.stop()
    expect(apis.Alert.alert).toBe(alert)
  })
})
