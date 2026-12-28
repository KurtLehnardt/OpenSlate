/** Fakes for the AI tests: a fetch that records what it was asked to send, and answers of the Messages API. */
import { CONSENT_VERSION, type AiGate } from '../guard'
import type { AiFetch, AiRequestInit, AiResponse, PlanPayload, PreparedPhoto, RecipePayload } from '../types'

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

export const PHOTO: PreparedPhoto = { jpegBase64: '/9j/4AAQSkZJRgABAQ==', width: 1568, height: 1176, approved: true }
