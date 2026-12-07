/**
 * The pure state machine behind ThemeProvider (contexts/ThemeContext.tsx):
 * the stored mode loads asynchronously, and a choice made before it arrives
 * must win over it.
 */
import { DEFAULT_THEME_MODE, type ThemeMode } from './themes'

export interface ThemeState {
  mode: ThemeMode
  /** True once the stored mode has been read (or reading failed) or the user chose. */
  loaded: boolean
  /** True once the user picked a mode in this session. */
  chosen: boolean
}

export type ThemeAction =
  | { type: 'loaded'; stored: ThemeMode }
  /** Reading the stored mode failed: keep the default. */
  | { type: 'load-failed' }
  | { type: 'choose'; mode: ThemeMode }

export const INITIAL_THEME_STATE: ThemeState = { mode: DEFAULT_THEME_MODE, loaded: false, chosen: false }

export function themeReducer(state: ThemeState, action: ThemeAction): ThemeState {
  switch (action.type) {
    case 'loaded':
      return state.chosen ? { ...state, loaded: true } : { ...state, mode: action.stored, loaded: true }
    case 'load-failed':
      return { ...state, loaded: true }
    case 'choose':
      return { mode: action.mode, loaded: true, chosen: true }
  }
}
