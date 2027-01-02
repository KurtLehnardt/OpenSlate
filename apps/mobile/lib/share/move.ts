/**
 * What goes from one import screen to the other when somebody taps the switch (docs/specs/share-extension.md, section 3.5).
 * In memory only, and taken once, like a shared item: the screen it came from is gone by then, so nothing is imported twice.
 */
import type { AppliedPages, PhotoPage } from '../recipe-import/photo-pages'

export interface MovedContent {
  kind: 'moved'
  /** The text in the box, with every correction. */
  text: string
  /** The pages that the text was read from, with the pictures that are still there. The next screen owns their files. */
  pages: readonly PhotoPage[]
  applied: AppliedPages | null
}

const PREFIX = 'moved-'
let count = 0
let waiting: { id: string; content: MovedContent } | null = null

/** Returns what the route of the next screen carries as `shared`. */
export function moveContent(content: Omit<MovedContent, 'kind'>): string {
  const id = `${PREFIX}${++count}`
  waiting = { id, content: { kind: 'moved', ...content } }
  return id
}

export function takeMoved(id: unknown): MovedContent | null {
  if (!waiting || waiting.id !== id) return null
  const { content } = waiting
  waiting = null
  return content
}
