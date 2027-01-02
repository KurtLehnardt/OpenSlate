import { useEffect } from 'react'
import { startAlexa } from '../components/alexa/alexaRuntime'

/**
 * Keeps the family's own server for Alexa in step while the app is on the screen (issue #554, docs/specs/smart-home.md, 10.5).
 * Mount it once near the root. In a build without such a server, and until a parent connects Alexa, it sends nothing.
 */
export function useAlexa(): void {
  useEffect(() => startAlexa(), [])
}
