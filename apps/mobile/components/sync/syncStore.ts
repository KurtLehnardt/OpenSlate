/**
 * What the rest of the app may know about household sync without loading it:
 * whether this build can sync at all, and whether this device syncs now. Plain
 * state with no import, so a picture tile or the settings menu can read it
 * without pulling in the engine or the native module.
 *
 * components/sync/syncRuntime.ts is the only writer. In a build made without
 * OPENSLATE_ICLOUD_SYNC=1 it never writes, so both stay false and every screen
 * behaves as it did before household sync existed.
 */
export interface HouseholdSyncFlags {
  /** This build has household sync (the native module, built with the flag). */
  available: boolean
  /** Sync is on on this device (kv sync.enabled). */
  enabled: boolean
}

const OFF: HouseholdSyncFlags = { available: false, enabled: false }

let flags: HouseholdSyncFlags = OFF
const listeners = new Set<() => void>()

export const householdSyncFlags = {
  get(): HouseholdSyncFlags {
    return flags
  },
  set(next: HouseholdSyncFlags): void {
    if (next.available === flags.available && next.enabled === flags.enabled) return
    flags = { available: next.available, enabled: next.available && next.enabled }
    for (const fn of [...listeners]) fn()
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
  /** Back to "this build has no sync" (tests). */
  reset(): void {
    householdSyncFlags.set(OFF)
  },
}

/**
 * A household invitation waiting for the person's answer (docs/specs/household-sync.md
 * 7.4; phase 4): a plain copy of lib/sync's Invitation, so this file imports nothing.
 */
export interface WaitingInvitation {
  id: string
  title: string
  ownerName: string
  url: string
  zone: { zoneName: string; ownerName: string }
  isOwner: boolean
}

/** The join sheet (components/sync/HouseholdJoinHost.tsx): the invitation it asks about, and whether it is open. */
export interface HouseholdJoinPrompt {
  invitation: WaitingInvitation | null
  /** The sheet is open: to answer `invitation`, (`paste`) to paste an invitation link, or (`icloud`) to look in the own iCloud. */
  open: boolean
  paste: boolean
  /** Use the household in my iCloud (7.5, #479). Set only while the sheet is open for it. */
  icloud?: true
}

const CLOSED: HouseholdJoinPrompt = { invitation: null, open: false, paste: false }

let prompt: HouseholdJoinPrompt = CLOSED
const promptListeners = new Set<() => void>()

/**
 * How long the sheet stays closed before it opens again, so iOS presents it afresh: a sheet
 * that iOS refused (another modal was up) or that shows another invitation (#335 N2).
 */
export const REOPEN_DELAY_MS = 400
let reopenTimer: ReturnType<typeof setTimeout> | null = null

function openSoon(): void {
  if (reopenTimer) clearTimeout(reopenTimer)
  reopenTimer = setTimeout(() => {
    reopenTimer = null
    if (prompt.invitation) setPrompt({ ...prompt, open: true, paste: false })
  }, REOPEN_DELAY_MS)
}

function setPrompt(next: HouseholdJoinPrompt): void {
  if (next.invitation === prompt.invitation && next.open === prompt.open && next.paste === prompt.paste && next.icloud === prompt.icloud) return
  prompt = next
  for (const fn of [...promptListeners]) fn()
}

/**
 * The join sheet's state. components/sync/syncRuntime.ts offers an invitation the
 * runtime took from the module (a tapped link) or resolved (a pasted one); Settings,
 * Household sharing and the welcome screen open it to paste a link. In a build without
 * household sync nothing ever opens it.
 */
export const householdJoin = {
  get(): HouseholdJoinPrompt {
    return prompt
  },
  /**
   * An invitation to answer: the sheet opens on its question. When it already shows a question
   * (another invitation, or one iOS never presented), it closes and opens again.
   */
  offer(invitation: WaitingInvitation): void {
    if (prompt.open && prompt.invitation && !prompt.paste) {
      setPrompt({ invitation, open: false, paste: false })
      openSoon()
      return
    }
    setPrompt({ invitation, open: true, paste: false })
  },
  /** The invitation was answered or dismissed; an open sheet stays open (it may still ask who you are). */
  forget(): void {
    setPrompt({ ...prompt, invitation: null })
  },
  /** Open the sheet on the paste-link field. */
  openPaste(): void {
    setPrompt({ invitation: null, open: true, paste: true })
  },
  /** Open the sheet on Use the household in my iCloud: it looks there, then asks (7.5, #479). */
  openICloud(): void {
    setPrompt({ invitation: null, open: true, paste: false, icloud: true })
  },
  /**
   * Show the waiting invitation again (after Back up first, from the Settings banner, or when iOS
   * did not present the sheet): it closes first and opens a moment later, so iOS presents it afresh.
   */
  reopen(): void {
    if (!prompt.invitation) return
    setPrompt({ ...prompt, open: false, paste: false })
    openSoon()
  },
  /** Close the sheet; a waiting invitation stays for Settings, Household sharing. */
  close(): void {
    if (reopenTimer) clearTimeout(reopenTimer)
    reopenTimer = null
    setPrompt({ invitation: prompt.invitation, open: false, paste: false })
  },
  subscribe(fn: () => void): () => void {
    promptListeners.add(fn)
    return () => {
      promptListeners.delete(fn)
    }
  },
  /** Back to nothing waiting (tests). */
  reset(): void {
    if (reopenTimer) clearTimeout(reopenTimer)
    reopenTimer = null
    setPrompt(CLOSED)
  },
}
