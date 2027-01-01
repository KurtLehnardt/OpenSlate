/**
 * Fakes for the AI tests: a fetch that records what it was asked to send, and answers of the Messages API and of the
 * OpenAI format. `SERVICES` has every kind of receiver in one form, so that each test of the rules runs with all of them.
 */
import { readAddress, type OwnAddress } from '../address'
import { CONSENT_VERSION, DOCUMENT_CONSENT_VERSION, type AiGate } from '../guard'
import { PLAIN, base64Of } from '../../testing/jpegs'
import { originOf, providerOf, type AiFetch, type AiRequestInit, type AiResponse, type DocumentItem, type DocumentItems, type DocumentPayload, type PlanPayload, type PreparedPhoto, type Receiver, type RecipePayload } from '../types'

/** Not a key. It only has the form of one. */
export const DUMMY_KEY = 'sk-ant-dummy-not-a-real-key-0000'

export const OPEN_GATE: AiGate = { labsOn: true, consent: { provider: 'anthropic', version: CONSENT_VERSION, at: '2026-12-27T10:00:00.000Z' } }

export interface Sent {
  url: string
  init: AiRequestInit
}

export function fakeFetch(answer: AiResponse | (() => Promise<AiResponse>)): { fetchImpl: AiFetch; sent: Sent[] } {
  const sent: Sent[] = []
  return {
    sent,
    fetchImpl: (url, init) => {
      sent.push({ url, init })
      return typeof answer === 'function' ? answer() : Promise.resolve(answer)
    },
  }
}

export const http = (status: number, body: unknown): AiResponse => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })

export const USAGE = { input_tokens: 3500, output_tokens: 1500 }

/** A Messages API answer whose text block holds `json` (a string is used as it is). */
export const message = (json: unknown, over: Record<string, unknown> = {}): AiResponse =>
  http(200, {
    type: 'message',
    role: 'assistant',
    stop_reason: 'end_turn',
    content: [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text: typeof json === 'string' ? json : JSON.stringify(json) },
    ],
    usage: USAGE,
    ...over,
  })

export const apiError = (status: number, type: string, text = 'x', code?: string): AiResponse =>
  http(status, { type: 'error', error: { type, message: text, ...(code ? { details: { error_code: code } } : {}) }, request_id: 'req_1' })

export const PLAN: PlanPayload = {
  recipes: [{ alias: 'r1', title: 'Tomato soup', mainIngredient: 'tomato', tags: ['Quick'], ingredientsOnHand: 4 }],
  fill: [{ weekday: 'monday', meal: 'dinner' }],
  wish: 'one soup',
}
export const PLAN_ANSWER = { choices: [{ weekday: 'monday', meal: 'dinner', recipe: 'r1' }] }

export const RECIPE: RecipePayload = { use: ['eggs', 'spinach'], leaveOut: ['shellfish'], diets: ['vegetarian'], wish: 'in one pan' }
export const RECIPE_ANSWER = {
  title: 'Spinach omelette',
  description: 'A quick omelette.',
  ingredients: ['4 eggs', '2 handfuls spinach'],
  steps: ['Beat the eggs.', 'Cook with the spinach.'],
}

export const FOODS_ANSWER = { foods: ['eggs'], maybe: ['cream'] }
/** A handwritten card as it is copied, with a word that nobody can read. */
export const CARD_ANSWER = { title: 'Plum cake', description: '', ingredients: ['500 g plums', '[?] g sugar'], steps: ['Mix it.', 'Bake it.'] }

/** A made-up flyer, and a recorded answer about it in the form of the schema. */
export const FLYER: DocumentPayload = { text: 'Dear families,\nSpring Concert on Thursday, March 11 at 6:30 PM in the gym.\nPlease return the permission form by March 5.\nBring a water bottle.' }
export const item = (over: Record<string, unknown> = {}) => ({ type: 'event', title: 'Spring Concert', date: '', weekday: 'none', end_date: '', start_time: '', end_time: '', place: '', ...over })
export const FLYER_ANSWER = {
  items: [
    item({ date: '03-11', weekday: 'thursday', start_time: '18:30', place: 'Gym' }),
    item({ type: 'task', title: 'Return the permission form', date: '03-05' }),
    item({ type: 'list_item', title: 'Water bottle' }),
  ],
}
const read = (over: Partial<DocumentItem>): DocumentItem => ({ type: 'event', title: 'Spring Concert', date: null, weekday: null, endDate: null, startTime: null, endTime: null, place: null, ...over })
/** The same answer after it was read. */
export const FLYER_ITEMS: DocumentItems = {
  items: [read({ date: '03-11', weekday: 'thursday', startTime: '18:30', place: 'Gym' }), read({ type: 'task', title: 'Return the permission form', date: '03-05' }), read({ type: 'list_item', title: 'Water bottle' })],
  dropped: 0,
}

export const PHOTO: PreparedPhoto = { jpegBase64: base64Of(PLAIN), width: 16, height: 12, approved: true }

// --- The OpenAI format -----------------------------------------------------------------------------------

export function addressOf(typed: string): OwnAddress {
  const read = readAddress(typed)
  if (!read.ok) throw new Error(`${typed} is refused: ${read.problem}`)
  return read.address
}
/** A service on the internet, and a computer at home. Neither exists. */
export const OWN = addressOf('https://ai.example.org/openai/v1')
export const HOME = addressOf('http://192.168.1.20:11434/v1')

/** The gate that lets requests to this receiver through, of both kinds. */
export function openGate(to: Receiver): AiGate {
  const origin = originOf(to)
  return {
    labsOn: true,
    consent: { provider: providerOf(to), version: CONSENT_VERSION, at: '2026-12-27T10:00:00.000Z', documents: { version: DOCUMENT_CONSENT_VERSION, at: '2026-12-27T10:00:00.000Z' }, ...(origin === null ? {} : { origin }) },
    ...(typeof to === 'string' ? {} : { own: { address: to, simpler: null } }),
  }
}

/** A Chat Completions answer whose text is `json` (a string is used as it is). */
export const completion = (json: unknown, over: { message?: object; choice?: object; body?: object } = {}): AiResponse =>
  http(200, {
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: typeof json === 'string' ? json : JSON.stringify(json), refusal: null, ...over.message }, finish_reason: 'stop', ...over.choice }],
    usage: { prompt_tokens: 3500, completion_tokens: 1500, total_tokens: 5000 },
    ...over.body,
  })
export const openAiError = (status: number, message = 'x', code: string | null = null, type = 'invalid_request_error'): AiResponse => http(status, { error: { message, type, param: null, code } })

/** One kind of receiver, with its answers. */
export interface FakeService {
  name: string
  to: Receiver
  model: string
  key: string | null
  urls: { answer: string; models: string }
  answer(json: unknown): AiResponse
  /** The answer has valid JSON, but the service says that it is cut off, was refused, or ended in a way nobody knows. */
  cutOff(json: unknown): AiResponse
  refused(json: unknown): AiResponse
  odd(json: unknown): AiResponse
  uncounted(json: unknown): AiResponse
  textless(): AiResponse
  error(status: number, text?: string): AiResponse
  models(ids: readonly string[]): AiResponse
  /** Every text in the body of a request, in its order. */
  texts(body: string): string[]
}

const textsIn = (messages: ReadonlyArray<{ content: unknown }>): string[] =>
  messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : (m.content as Array<{ type: string; text?: string }>).flatMap((b) => (b.type === 'text' ? [b.text!] : []))))

const openAiFormat = {
  answer: (json: unknown) => completion(json),
  cutOff: (json: unknown) => completion(json, { choice: { finish_reason: 'length' } }),
  refused: (json: unknown) => completion(json, { message: { refusal: 'I cannot help with that.' } }),
  odd: (json: unknown) => completion(json, { choice: { finish_reason: 'something_new' } }),
  uncounted: (json: unknown) => completion(json, { body: { usage: null } }),
  textless: () => completion('', { message: { content: null } }),
  error: (status: number, text?: string) => openAiError(status, text),
  models: (ids: readonly string[]) => http(200, { object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 1, owned_by: 'x' })) }),
  texts: (body: string) => textsIn((JSON.parse(body) as { messages: Array<{ content: unknown }> }).messages),
}

export const SERVICES: readonly FakeService[] = [
  {
    name: 'Anthropic',
    to: 'anthropic',
    model: 'claude-opus-5-6',
    key: DUMMY_KEY,
    urls: { answer: 'https://api.anthropic.com/v1/messages', models: 'https://api.anthropic.com/v1/models?limit=1000' },
    answer: (json) => message(json),
    cutOff: (json) => message(json, { stop_reason: 'max_tokens' }),
    refused: (json) => message(json, { stop_reason: 'refusal' }),
    odd: (json) => message(json, { stop_reason: 'something_new' }),
    uncounted: (json) => message(json, { usage: null }),
    textless: () => message('', { content: [] }),
    error: (status, text) => apiError(status, 'x', text),
    models: (ids) => http(200, { data: ids.map((id) => ({ type: 'model', id, display_name: id, capabilities: { structured_outputs: { supported: true }, image_input: { supported: true } } })), has_more: false }),
    texts: (body) => {
      const { system, messages } = JSON.parse(body) as { system?: string; messages: Array<{ content: unknown }> }
      return [...(system === undefined ? [] : [system]), ...textsIn(messages)]
    },
  },
  { ...openAiFormat, name: 'OpenAI', to: 'openai', model: 'gpt-6.2-sol', key: 'sk-proj-dummy-not-a-real-key-1111', urls: { answer: 'https://api.openai.com/v1/chat/completions', models: 'https://api.openai.com/v1/models' } },
  { ...openAiFormat, name: 'an own address with a key', to: OWN, model: 'openai/gpt-oss-120b', key: 'gsk_dummynotarealkey2222', urls: { answer: `${OWN.base}/chat/completions`, models: `${OWN.base}/models` } },
  { ...openAiFormat, name: 'a computer at home without a key', to: HOME, model: 'llama3.2:3b', key: null, urls: { answer: `${HOME.base}/chat/completions`, models: `${HOME.base}/models` } },
]
