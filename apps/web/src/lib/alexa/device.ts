/**
 * The app's side of the server: one device of the family connects with the code that Alexa said, brings its copy when
 * something in it has changed, and takes what was said to Alexa (docs/specs/smart-home.md, 10.5). Framework free.
 */
import { ALEXA_LIMITS, readAlexaCommandBody, readAlexaDeviceRequest, type AlexaCommand, type AlexaSyncAnswer } from '@skylite/shared'
import { COMMAND_DAYS, type SkillDeps } from './skill'

/** A code is dead after this many wrong ones, so that nobody finds it by trying. */
export const CODE_TRIES = 5

export interface DeviceDeps extends Pick<SkillDeps, 'store' | 'now' | 'hash' | 'seal' | 'open'> {
  /** 32 random bytes as base64url. */
  newToken(): string
}

export type DeviceError = 'invalid_request' | 'wrong_code' | 'not_connected' | 'rate_limited' | 'server_error' | 'not_configured' | 'too_large'
export interface DeviceAnswer {
  status: number
  body: object | { error: DeviceError }
}

const TOKEN = /^Bearer ([A-Za-z0-9_-]{43})$/

async function link(code: string, deps: DeviceDeps): Promise<DeviceAnswer> {
  const now = new Date(deps.now()).toISOString()
  const hash = deps.hash('code', code)
  for (const pending of await deps.store.pendingCodes(now)) {
    // Counted before it is compared: many tries at once are still only a few.
    if (pending.tries >= CODE_TRIES || !(await deps.store.countTry(pending))) continue
    if (pending.codeHash !== hash) continue
    const token = deps.newToken()
    if (await deps.store.connect(pending, deps.hash('token', token), now)) return { status: 200, body: { token } }
  }
  return { status: 400, body: { error: 'wrong_code' } }
}

export async function handleDevice(authorization: string | null, body: string, deps: DeviceDeps): Promise<DeviceAnswer> {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return { status: 400, body: { error: 'invalid_request' } }
  }
  const request = readAlexaDeviceRequest(json)
  if (!request) return { status: 400, body: { error: 'invalid_request' } }
  if (request.op === 'link') return link(request.code, deps)

  const token = TOKEN.exec(authorization ?? '')?.[1]
  const found = token ? await deps.store.linkOfToken(deps.hash('token', token)) : null
  if (!found) return { status: 401, body: { error: 'not_connected' } }
  if (request.op === 'unlink') {
    await deps.store.removeLink(found.id)
    return { status: 200, body: {} }
  }

  const now = deps.now()
  const nowIso = new Date(now).toISOString()
  // The copy first. Between the two steps something may be there twice, and the skill says it once.
  if (request.snapshot) await deps.store.saveSnapshot(found.id, deps.seal(JSON.stringify(request.snapshot)), nowIso)
  else if (!found.seenAt || now - Date.parse(found.seenAt) >= 60_000) await deps.store.seen(found.id, nowIso)
  if (request.done.length > 0) await deps.store.removeCommands(found.id, request.done)

  const commands: AlexaCommand[] = []
  const broken: string[] = []
  for (const waiting of await deps.store.commands(found.id, new Date(now - COMMAND_DAYS * 86_400_000).toISOString(), ALEXA_LIMITS.commands)) {
    try {
      const command = readAlexaCommandBody(JSON.parse(deps.open(waiting.body)))
      if (command) commands.push({ id: waiting.id, at: new Date(waiting.at).toISOString(), command })
      else broken.push(waiting.id)
    } catch {
      broken.push(waiting.id)
    }
  }
  if (broken.length > 0) await deps.store.removeCommands(found.id, broken)
  const answer: AlexaSyncAnswer = { commands, needsSnapshot: !request.snapshot && !found.snapshot }
  return { status: 200, body: answer }
}
