/**
 * The one interface behind every AI feature (docs/specs/recipe-ideas.md, 10.1). A writer is Apple's
 * model on the device or a provider the family has its own key for. Callers get a writer from the
 * guard (guard.ts) and never build one themselves.
 */
import type { PlanSlot } from '@skylite/shared'
import type { OwnAddress } from './address'
import type { AiErrorCode } from './errors'

export type WriterId = 'apple' | 'anthropic' | 'openai' | 'compatible'

/** Writers that are reached over the network: with the family's own key, or at an address of its own. */
export type ProviderId = Exclude<WriterId, 'apple'>
/** The companies whose host is fixed. */
export type CompanyId = Exclude<ProviderId, 'compatible'>

/** Who gets a request. An address of the family's own is a receiver only together with the address itself. */
export type Receiver = CompanyId | OwnAddress

export const providerOf = (to: Receiver): ProviderId => (typeof to === 'string' ? to : to.provider)
/** Scheme, host and port of an own address: a consent and a key are for this one only. Null for a company. */
export const originOf = (to: Receiver): string | null => (typeof to === 'string' ? null : to.origin)
/** The same receiver, the path of an own address included. */
export const sameReceiver = (a: Receiver | null, b: Receiver | null): boolean =>
  a === b || (a !== null && b !== null && typeof a !== 'string' && typeof b !== 'string' && a.base === b.base)

/**
 * How a service is asked for JSON: with the schema, with "any JSON object", or only in words. The prompt for an own
 * address describes the form in words each time, and every answer is checked in the same way (schemas.ts).
 */
export const ANSWER_FORMS = ['schema', 'json', 'text'] as const
export type AnswerForm = (typeof ANSWER_FORMS)[number]

/** Tokens the provider counted. Failures can have them too, because they are billed. Some services count nothing. */
export interface Usage {
  inputTokens: number
  outputTokens: number
}

export interface Success<T> {
  ok: true
  value: T
  usage: Usage | null
}

export interface Failure {
  ok: false
  code: AiErrorCode
  /** The fixed sentence of the code. */
  message: string
  usage: Usage | null
}

export type Result<T> = Success<T> | Failure

export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
export type Weekday = (typeof WEEKDAYS)[number]

/** What a plan request sends (spec 9.2). Built by buildPlanRequest in payload.ts. */
export interface PlanPayload {
  recipes: readonly PlanPayloadRecipe[]
  fill: ReadonlyArray<{ weekday: Weekday; meal: PlanSlot }>
  wish: string
}

export interface PlanPayloadRecipe {
  /** `r1` to `r60`. The recipe's own id stays on the device. */
  alias: string
  title: string
  mainIngredient: string
  tags: readonly string[]
  ingredientsOnHand: number
}

/** What a new recipe request sends (spec 9.2). Built by buildRecipePayload in payload.ts. */
export interface RecipePayload {
  use: readonly string[]
  leaveOut: readonly string[]
  diets: readonly string[]
  wish: string
}

export interface PlanAnswer {
  choices: Array<{ weekday: Weekday; meal: PlanSlot; recipe: string }>
}

/** A recipe as the model wrote it. It is not checked for allergies: that is checkGeneratedRecipe's job. */
export interface RecipeAnswer {
  title: string
  description: string
  ingredients: string[]
  steps: string[]
}

/** Each task with what goes in and what comes out. */
export interface Tasks {
  plan: { input: PlanPayload; answer: PlanAnswer }
  recipe: { input: RecipePayload; answer: RecipeAnswer }
}
export type Task = keyof Tasks

/**
 * A photo ready to be sent. The code that makes it must write a new JPEG without the location and
 * camera data of the original: payload.ts checks the form and the size, not the metadata.
 */
export interface PreparedPhoto {
  /** JPEG bytes as base64, without a `data:` prefix. */
  jpegBase64: string
  width: number
  height: number
  /** True only when a parent was shown this photo and chose to send it. Asked again for every photo. */
  approved: boolean
}

export interface RecipeWriter {
  readonly id: WriterId
  generateJson<K extends Task>(task: K, input: Tasks[K]['input'], signal: AbortSignal): Promise<Result<Tasks[K]['answer']>>
  /** The names of the foods in the photo. */
  readPhoto?(photo: PreparedPhoto, signal: AbortSignal): Promise<Result<string[]>>
}

export interface ModelInfo {
  id: string
  name: string
  /** Whether the model can read a photo. */
  images: boolean
}

/** The form of a model name in the OpenAI format, such as `openai/gpt-oss-120b`, `llama3.2:3b` or `@cf/meta/llama-4-scout`. One that does not fit is not put into a request. */
export const isModelName = (id: unknown): id is string => typeof id === 'string' && /^(?=.{1,200}$)@?[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(id)

/** The slice of a fetch Response the AI code uses. */
export interface AiResponse {
  status: number
  /** The address that answered, when the platform says so. */
  url?: string
  redirected?: boolean
  text(): Promise<string>
}

export interface AiRequestInit {
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
  redirect: 'manual'
  credentials: 'omit'
  signal: AbortSignal
}

/** The platform's fetch, handed in from outside. It must be expo/fetch: see transport.ts for the reason. */
export type AiFetch = (url: string, init: AiRequestInit) => Promise<AiResponse>
