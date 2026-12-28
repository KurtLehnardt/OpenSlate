import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { logError } from '../lib/logger';
import { createListening, type Listening, type ListeningState } from '../lib/recipe-ideas/listening';
import { LISTENING_SPOKEN } from '../lib/recipe-ideas/speak-words';
import { presentation } from '../lib/screensaver/presented';
import { getSpeech } from '../modules/openslate-speech';

/** VoiceOver may be interrupted and never report that it finished. */
const SPOKEN_AT_MOST_MS = 8000;

/** Resolves when VoiceOver has said it, at once without VoiceOver. */
async function sayFirst(): Promise<void> {
  if (Platform.OS !== 'ios' || !(await AccessibilityInfo.isScreenReaderEnabled())) return;
  await new Promise<void>((resolve) => {
    const over = () => {
      clearTimeout(timer);
      finished.remove();
      resolve();
    };
    const timer = setTimeout(over, SPOKEN_AT_MOST_MS);
    const finished = AccessibilityInfo.addEventListener('announcementFinished', (e) => {
      if (e.announcement === LISTENING_SPOKEN) over();
    });
    AccessibilityInfo.announceForAccessibility(LISTENING_SPOKEN);
  });
}

const isCovered = () => presentation.isBlocked() || presentation.isOverlayUp();

/**
 * One microphone button (lib/recipe-ideas/listening.ts) with the app around it: it stops when the app leaves the
 * front, the screensaver or a sheet covers the screen, or the person goes to another screen.
 */
export function useListening(hints: () => readonly string[]) {
  const [state, setState] = useState<ListeningState>({ at: 'idle' });
  const focused = useRef(false);
  const latestHints = useRef(hints);
  useEffect(() => {
    latestHints.current = hints;
  }, [hints]);

  const made = useRef<Listening | null>(null);
  const listening = useCallback((): Listening | null => {
    const speech = getSpeech();
    if (!made.current && speech) {
      made.current = createListening({
        speech,
        onChange: setState,
        isClear: () => focused.current && AppState.currentState === 'active' && !isCovered(),
        sayFirst,
        hints: () => latestHints.current(),
        onError: (error, op) => logError('recipe-ideas', error, { op: `speech-${op}` }),
      });
    }
    return made.current;
  }, []);

  useEffect(() => {
    const cover = () => {
      if (isCovered()) made.current?.interrupt('covered');
    };
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') made.current?.interrupt(next === 'background' ? 'background' : 'inactive');
    });
    const off = [presentation.subscribe(cover), presentation.subscribeOverlayUp(cover)];
    return () => {
      app.remove();
      for (const stop of off) stop();
    };
  }, []);

  // Another screen on top, or this one gone. What was heard and is still to be checked stays.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        made.current?.leaveIfListening();
      };
    }, []),
  );

  const start = useCallback(() => listening()?.start(), [listening]);
  const done = useCallback(() => made.current?.done(), []);
  const leave = useCallback(() => made.current?.leave(), []);
  return { state, start, done, leave };
}
