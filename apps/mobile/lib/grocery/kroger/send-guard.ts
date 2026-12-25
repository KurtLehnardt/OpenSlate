/**
 * A send guard that lives as long as the app process, not the send screen. The cart add is additive, so a
 * second add while the first is unfinished, after its outcome is unknown, or from a list that shows added
 * items again, would put items in the cart twice. The screen's own phase is lost when the user leaves and
 * comes back, so this guard is kept in memory outside the screen. It holds a state and how the last send
 * ended (counts, kinds of failure and fixed texts), never a product.
 */
import type { SendPhase } from './send-state'

export type GuardState = 'free' | 'in_flight' | 'unsure'

export interface SendGuard {
  state(): GuardState
  /** Takes the guard for a send. False when a send is in flight or the last one still waits for the user's check. */
  begin(): boolean
  /**
   * The send ended. An unknown outcome, or one that added only some items, keeps the guard until the user
   * acknowledges; anything else frees it.
   */
  settle(result: SendPhase): void
  /** How the last send ended. Null before one, during one and after the user's check. */
  result(): SendPhase | null
  /** The user says they checked their Kroger cart. */
  acknowledge(): void
  subscribe(listener: (state: GuardState) => void): () => void
}

/** Whether adding again after this needs the user to say they checked their cart. */
const holds = (r: SendPhase) => r.kind === 'uncertain' || r.kind === 'partly' || (r.kind === 'rejected' && !!r.confirmed)

export function createSendGuard(): SendGuard {
  let current: GuardState = 'free'
  let last: SendPhase | null = null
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
      last = null
      set('in_flight')
      return true
    },
    settle(result) {
      if (current !== 'in_flight') return
      last = result
      set(holds(result) ? 'unsure' : 'free')
    },
    result: () => last,
    acknowledge() {
      if (current !== 'unsure') return
      last = null
      set('free')
    },
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}
