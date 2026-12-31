/** The JSON of Alexa on both sides of skill.ts. Only the fields that are used are read, and each is checked. */
import type { AlexaAnswer, AlexaRequest, AlexaState } from './skill'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const at = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, key) => (isObject(o) ? o[key] : undefined), v)
const text = (v: unknown, max = 3000): string | null => (typeof v === 'string' && v !== '' && v.length <= max ? v : null)

/** What the skill asked last. Alexa brings it back as it was, within the signed request. */
function readState(v: unknown): AlexaState {
  if (!isObject(v)) return {}
  const who = text(v.who, 200)
  if (v.ask === 'who' && text(v.chore, 64)) return { ask: 'who', chore: v.chore as string }
  if (v.ask === 'which' && Array.isArray(v.chores) && v.chores.length <= 5 && v.chores.every((c) => text(c, 64))) return { ask: 'which', chores: v.chores as string[], ...(who && { who }) }
  return {}
}

function readSlots(v: unknown): Record<string, string> {
  const slots: Record<string, string> = {}
  if (!isObject(v)) return slots
  for (const [name, slot] of Object.entries(v)) {
    const value = text(at(slot, 'value'))?.trim()
    // "?" is what Alexa writes for a number that it did not understand.
    if (/^[a-z]{1,20}$/.test(name) && value && value !== '?') slots[name] = value
  }
  return slots
}

export interface Incoming {
  /** The id of the skill that Alexa thinks it is talking to. */
  skillId: string | null
  timestamp: unknown
  request: AlexaRequest
}

export function readRequest(body: string): Incoming | null {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return null
  }
  const type = text(at(json, 'request', 'type'), 100)
  const requestId = text(at(json, 'request', 'requestId'), 500)
  const user = text(at(json, 'context', 'System', 'user', 'userId')) ?? text(at(json, 'session', 'user', 'userId'))
  if (!type || !requestId || !user) return null
  return {
    skillId: text(at(json, 'context', 'System', 'application', 'applicationId'), 300) ?? text(at(json, 'session', 'application', 'applicationId'), 300),
    timestamp: at(json, 'request', 'timestamp'),
    request: {
      user,
      requestId,
      type,
      intent: text(at(json, 'request', 'intent', 'name'), 100),
      slots: readSlots(at(json, 'request', 'intent', 'slots')),
      isNew: at(json, 'session', 'new') !== false,
      state: readState(at(json, 'session', 'attributes')),
    },
  }
}

const REPROMPT = 'What would you like?'

export function writeAnswer(answer: AlexaAnswer | null, isNew: boolean): object {
  // The end of a session may not be answered with words.
  if (!answer) return { version: '1.0', response: {} }
  const { say, state, listen, bye, code } = answer
  if (code) {
    const digits = `<say-as interpret-as="digits">${code}</say-as>`
    return {
      version: '1.0',
      response: {
        outputSpeech: {
          type: 'SSML',
          ssml: `<speak>${say} In OpenSlate, open More, Calendars and weather, Alexa, and type this code: ${digits}. <break time="1s"/> Once more: ${digits}. It works for ten minutes, and it is in your Alexa app too.</speak>`,
        },
        card: { type: 'Simple', title: 'OpenSlate', content: `Type this code in OpenSlate, in More, Calendars & weather, Alexa: ${code}\nIt works for ten minutes. Give it to nobody else.` },
        shouldEndSession: true,
      },
    }
  }
  const asks = state !== undefined || listen === true
  // Somebody who opened the skill may go on. A question asked in one breath ends with its answer.
  const goesOn = !bye && (asks || !isNew)
  return {
    version: '1.0',
    sessionAttributes: state ?? {},
    response: {
      outputSpeech: { type: 'PlainText', text: say },
      ...(goesOn && { reprompt: { outputSpeech: { type: 'PlainText', text: asks ? say : REPROMPT } } }),
      shouldEndSession: !goesOn,
    },
  }
}
