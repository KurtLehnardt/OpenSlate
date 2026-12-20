/**
 * A send guard that lives as long as the app process, not the send screen. The cart add is additive, so a
 * second add while the first is unfinished, or after its outcome is unknown, would put the items in the
 * cart twice. The screen's own phase is lost when the user leaves and comes back, so this guard is kept
 * in memory outside the screen. It holds a state only, never anything Kroger returned.
 */
export type GuardState = 'free' | 'in_flight' | 'unsure'

export interface SendGuard {
  state(): GuardState
  /** Takes the guard for a send. False when a send is in flight or its outcome is still unconfirmed. */
  begin(): boolean
  /** The PUT settled. An unknown outcome keeps the guard until the user acknowledges; anything else frees it. */
  settle(outcome: 'added' | 'rejected' | 'uncertain'): void
  /** The user says they checked their Kroger cart. */
  acknowledge(): void
  subscribe(listener: (state: GuardState) => void): () => void
}

export function createSendGuard(): SendGuard {
  let current: GuardState = 'free'
  const listeners = new Set<(s: GuardState) => void>()
  const set = (next: GuardState) => {
    if (next === current) return
    current = next
    for (const l of [...listeners]) l(next)
  }
  return {
    state: () => current,
    begin() {
      if (current !== 'free') return false
      set('in_flight')
      return true
    },
    settle(outcome) {
      if (current === 'in_flight') set(outcome === 'uncertain' ? 'unsure' : 'free')
    },
    acknowledge() {
      if (current === 'unsure') set('free')
    },
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}
