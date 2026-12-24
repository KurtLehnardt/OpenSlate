import { useCallback, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'
import type { ToastMessage } from '../components/pantry/PantryToast'
import { useUndoCompletion } from './mutations/useTaskMutations'
import { completionToastText, completionUndoMs, undoneToastText } from '../lib/device-mode'
import type { TaskCompletionRecord } from '../lib/db/rows'

/** The toast after Undo (or a failed one) has no action: a short confirmation. */
const RESULT_MS = 4_000

export type CompletedTask = { id: string; title: string }
export type ToastCompletion = Pick<TaskCompletionRecord, 'id' | 'member_id' | 'completed_at' | 'status'>

/**
 * The Undo toast that follows a completion on a shared family display
 * (issue #366). Render `<PantryToast toast={toast} onDismiss={dismiss} />`
 * (the app's undo toast) and call `onCompleted` after a completion. The
 * toast says whose chore it was ("Ann: Feed the dog done"), is announced to
 * VoiceOver (Android's live region already speaks it), and stays for
 * COMPLETION_UNDO_MS (8 s), or longer while a screen reader is on. Undo takes
 * back exactly that completion, once, with no PIN while the toast is up
 * (undoCompletionAccess), unless its stars are already spent; then the toast
 * says what happened.
 *
 * One toast at a time: a second completion replaces the first toast, so only
 * the latest completion can be undone from it. The screen dismisses it when
 * the Tasks segment changes, so it never sits over Rewards.
 */
export function useCompletionUndo() {
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const screenReader = useRef(false)
  // mutateAsync is stable; the mutation object is not.
  const { mutateAsync: undoAsync } = useUndoCompletion()

  useEffect(() => {
    let alive = true
    AccessibilityInfo.isScreenReaderEnabled?.()
      .then((on) => {
        if (alive) screenReader.current = on
      })
      .catch(() => undefined)
    const sub = AccessibilityInfo.addEventListener?.('screenReaderChanged', (on: boolean) => {
      screenReader.current = on
    })
    return () => {
      alive = false
      sub?.remove()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const show = useCallback((next: ToastMessage, ms: number) => {
    if (timer.current) clearTimeout(timer.current)
    setToast(next)
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(next.text)
    timer.current = setTimeout(() => {
      timer.current = null
      setToast(null)
    }, ms)
  }, [])

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setToast(null)
  }, [])

  const onCompleted = useCallback(
    (task: CompletedTask, memberName: string | undefined, completion: ToastCompletion) => {
      let used = false
      show(
        {
          text: completionToastText(memberName, task.title),
          undo: () => {
            if (used) return
            used = true
            dismiss()
            undoAsync({ task, completion })
              .then((result) => show({ text: undoneToastText(memberName, task.title, result) }, RESULT_MS))
              .catch(() => show({ text: 'Could not undo. Please try again.' }, RESULT_MS))
          },
        },
        completionUndoMs(screenReader.current)
      )
    },
    [show, dismiss, undoAsync]
  )

  return { toast, dismiss, onCompleted }
}
