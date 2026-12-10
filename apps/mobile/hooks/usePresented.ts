import { useEffect, useState } from 'react'
import { createPresentedBinding, presentation } from '../lib/screensaver/presented'

/**
 * Every RN <Modal> (and sheet) calls this with its `visible` state and uses the
 * result as the Modal's `visible`:
 *
 *     const modalVisible = usePresented(visible)
 *     <Modal visible={modalVisible} ...>
 *
 * While `visible` is true the screensaver is blocked (no idle, no keep-awake,
 * lib/screensaver/presented.ts), including when the component unmounts while
 * visible. If the screensaver overlay is up when the Modal wants to appear,
 * the overlay is dismissed first and the result turns true once it is gone,
 * because iOS refuses to present a second modal in the same moment.
 */
export function usePresented(visible: boolean): boolean {
  const [ready, setReady] = useState(false)
  const [binding] = useState(() => createPresentedBinding(presentation, setReady))
  useEffect(() => {
    binding.set(visible)
  }, [binding, visible])
  useEffect(() => () => binding.dispose(), [binding])
  // No overlay in the way: no delay at all (not even one render).
  return visible && (ready || !presentation.isOverlayActive())
}
