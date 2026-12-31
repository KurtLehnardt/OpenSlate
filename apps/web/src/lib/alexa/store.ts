/** What the server keeps for Alexa. Only hashes of the ids, the token and the code, and nothing readable of the household. */
export interface AlexaLink {
  id: string
  /** Whether a device of the family is connected. Before that there is only a code. */
  connected: boolean
  /** The app's copy, sealed. */
  snapshot: string | null
  /** When the device asked last. */
  seenAt: string | null
}

export interface WaitingCommand {
  id: string
  at: string
  /** Sealed. */
  body: string
}

export interface PendingCode {
  linkId: string
  codeHash: string
  tries: number
}

export interface AlexaStore {
  /** By the hash of the account that Alexa names. */
  linkOfUser(userHash: string): Promise<AlexaLink | null>
  linkOfToken(tokenHash: string): Promise<AlexaLink | null>
  /** Makes the row of this account when there is none. The device that is connected stays so until the code is used. */
  offerCode(userHash: string, codeHash: string, expiresAt: string): Promise<void>
  /** The codes that can still be used. */
  pendingCodes(nowIso: string): Promise<PendingCode[]>
  /** Counts a try. False when somebody else tried at the same moment, and then nothing may be compared. */
  countTry(code: PendingCode): Promise<boolean>
  /** Uses the code up. Another device that was connected is not any more, and what was kept for it is gone. */
  connect(code: PendingCode, tokenHash: string, nowIso: string): Promise<boolean>
  seen(linkId: string, nowIso: string): Promise<void>
  saveSnapshot(linkId: string, sealed: string, nowIso: string): Promise<void>
  /** Oldest first. */
  commands(linkId: string, sinceIso: string, limit: number): Promise<WaitingCommand[]>
  /** The same id twice is one command. */
  addCommand(linkId: string, command: WaitingCommand): Promise<void>
  removeCommands(linkId: string, ids: readonly string[]): Promise<void>
  /** With everything that belongs to it. */
  removeLink(linkId: string): Promise<void>
  /** Links that no device has used since then, and codes that nobody used. */
  removeUnused(sinceIso: string): Promise<void>
}
