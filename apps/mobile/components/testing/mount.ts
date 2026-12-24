/** Mount a React element with react-dom under jsdom, inside act, for component tests. */
import type { ReactElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/**
 * Every root a test left mounted. An unmounted root never runs its effect cleanups, so a component's timer would
 * fire after the test ended (the DayView `scrollTo is not a function` crash that failed `main` came from this).
 * Importing this module registers an `afterEach` that unmounts them all, whatever the test's own teardown did.
 *
 * Order matters: vitest runs `afterEach` hooks in reverse order of registration. The leak guard
 * (lib/testing/leak-guard.ts, a setup file) registers first, so it runs LAST, after this unmount and after any
 * `afterEach` a test file registers itself. Do not move the guard's registration later.
 */
const open = new Set<() => void>()
afterEach(() => {
  for (const unmount of [...open]) unmount()
})

export function mount(element: ReactElement) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(element))
  const unmount = () => {
    if (!open.delete(unmount)) return
    act(() => root.unmount())
    host.remove()
  }
  open.add(unmount)
  return {
    host,
    rerender: (next: ReactElement) => act(() => root.render(next)),
    unmount,
    act,
  }
}

export const byTestId = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
