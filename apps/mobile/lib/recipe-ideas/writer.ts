/**
 * The part of the AI writer that a new recipe needs. These are copies, word for word, of types in
 * lib/ai/types.ts and lib/ai/errors.ts. A guard (lib/no-cloud-code.test.ts) allows no file outside lib/ai to
 * use lib/ai until the switch and the consent exist. The PR that adds them replaces this file by an import.
 * Until then writer.test.ts keeps the copies equal, and a writer from lib/ai fits `RecipeOnlyWriter`.
 */
export type WriterId = 'apple' | 'anthropic' | 'openai' | 'compatible'

export type AiErrorCode =
  | 'not_allowed'
  | 'storage_not_ready'
  | 'not_prepared'
  | 'photo_not_sendable'
  | 'no_internet'
  | 'timeout'
  | 'cancelled'
  | 'key_refused'
  | 'no_credit'
  | 'busy'
  | 'rejected'
  | 'provider_problem'
  | 'refused'
  | 'too_long'
  | 'invalid_answer'

/** Tokens the provider counted. Failures can have them too, because they are billed. */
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

/** What a new recipe request sends (spec 9.2). Built by buildRecipePayload in payload.ts. */
export interface RecipePayload {
  use: readonly string[]
  leaveOut: readonly string[]
  diets: readonly string[]
  wish: string
}

/** A recipe as the model wrote it. It is not checked for allergies: that is checkGeneratedRecipe's job. */
export interface RecipeAnswer {
  title: string
  description: string
  ingredients: string[]
  steps: string[]
}

/** The one task of a RecipeWriter that is used here. */
export interface RecipeOnlyWriter {
  readonly id: WriterId
  generateJson(task: 'recipe', input: RecipePayload, signal: AbortSignal): Promise<Result<RecipeAnswer>>
}
