import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import type { ToastMessage } from '../components/pantry/PantryToast';
import { useUndoWeekToList } from './mutations/useWeekToList';
import { undoSummary, type WeekAdded } from '../lib/meal-plan/week-groceries';

const TOAST_MS = 8000;

/**
 * The toast that follows "add to a shopping list" (the week sheet and the
 * recipe sheet): the summary with Undo, then the summary of what Undo reverted.
 * Render `<PantryToast toast={toast} onDismiss={dismiss} />`. The toast times
 * out after 8 seconds and is announced to VoiceOver (Android's live region
 * already speaks it).
 */
export function useAddedToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoAdd = useUndoWeekToList();

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const showToast = useCallback((next: ToastMessage) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(next);
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(next.text);
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  const dismiss = useCallback(() => setToast(null), []);
  const onAdded = useCallback(
    (text: string, done: WeekAdded) => {
      showToast({
        text,
        undo: () => {
          undoAdd
            .mutateAsync(done)
            .then((reverted) => showToast({ text: undoSummary(done, reverted) }))
            .catch(() => showToast({ text: 'Could not undo. Please try again.' }));
        },
      });
    },
    [showToast, undoAdd]
  );
  return { toast, dismiss, showToast, onAdded };
}
