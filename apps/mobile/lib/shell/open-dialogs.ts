/**
 * Whether a system alert or action sheet is open. iOS draws them itself, so they do not register with
 * lib/screensaver/presented.ts, and the screensaver comes up behind them. Going back to Today
 * (hooks/useReturnHome.ts) must not take away the screen a question is about. Pure: the two APIs come in.
 */
interface DialogButton {
  text?: string
  onPress?: (value?: never) => unknown
}
type AnyFn = (...args: never[]) => unknown

export interface DialogApis {
  Alert: { alert: AnyFn }
  ActionSheetIOS?: { showActionSheetWithOptions: AnyFn }
}

export interface DialogWatch {
  isOpen(): boolean
  /** A touch reached the app: a dialog takes every touch, so none is open. This also ends one that closed without an answer. */
  touched(): void
  /** Puts the two functions back. */
  stop(): void
}

export function watchDialogs({ Alert, ActionSheetIOS }: DialogApis): DialogWatch {
  const open = new Set<object>()
  const opened = () => {
    const dialog = {}
    open.add(dialog)
    return () => void open.delete(dialog)
  }

  const alert = Alert.alert as (title: string, message?: string, buttons?: DialogButton[], ...rest: unknown[]) => unknown
  const watchedAlert = (title: string, message?: string, buttons?: DialogButton[], ...rest: unknown[]) => {
    const close = opened()
    // Without buttons iOS draws its own "OK", in the device's language. A button without a text leaves that to it.
    const answers = buttons && buttons.length > 0 ? buttons : [{}]
    const watched = answers.map((button: DialogButton) => ({
      ...button,
      onPress: (value?: never) => {
        close()
        return button.onPress?.(value)
      },
    }))
    return alert.call(Alert, title, message, watched, ...rest)
  }
  Alert.alert = watchedAlert as AnyFn

  const sheet = ActionSheetIOS?.showActionSheetWithOptions as ((options: unknown, callback: (index: number) => unknown) => unknown) | undefined
  const watchedSheet = (options: unknown, callback: (index: number) => unknown) => {
    const close = opened()
    return sheet?.call(ActionSheetIOS, options, (index) => {
      close()
      return callback(index)
    })
  }
  if (ActionSheetIOS && sheet) ActionSheetIOS.showActionSheetWithOptions = watchedSheet as AnyFn

  return {
    isOpen: () => open.size > 0,
    touched: () => open.clear(),
    stop() {
      Alert.alert = alert as AnyFn
      if (ActionSheetIOS && sheet) ActionSheetIOS.showActionSheetWithOptions = sheet as AnyFn
    },
  }
}
