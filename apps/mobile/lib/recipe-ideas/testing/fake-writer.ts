/** A writer for tests. It answers what it is told to and records what it was asked. It never uses the network. */
import type { AiErrorCode } from '../../ai/errors'
import type { Failure, RecipeAnswer, RecipePayload, Result } from '../../ai/types'
import type { RecipeOnlyWriter } from '../new-recipe'

export const GOOD_ANSWER: RecipeAnswer = {
  title: 'Spinach omelette',
  description: 'A quick omelette for two.',
  ingredients: ['4 eggs', '2 handfuls spinach', '1 tbsp olive oil', '1/2 tsp salt'],
  steps: ['Beat the eggs with the salt.', 'Heat the oil in a pan and cook the spinach until wilted.', 'Pour in the eggs and cook until set.'],
}

export const PAYLOAD: RecipePayload = { use: ['eggs', 'spinach'], leaveOut: ['peanut'], diets: [], wish: 'in one pan' }

export interface FakeWriter extends RecipeOnlyWriter {
  readonly asked: RecipePayload[]
}

/** `answer` can be anything a broken model could give: the check must cope with it, whatever the types say. */
export function fakeWriter(answer: unknown | (() => Promise<unknown>)): FakeWriter {
  const asked: RecipePayload[] = []
  return {
    id: 'apple',
    asked,
    async generateJson(_task, input) {
      asked.push(input)
      return (typeof answer === 'function' ? await (answer as () => Promise<unknown>)() : answer) as Result<RecipeAnswer>
    },
  }
}

export const answered = (value: unknown): Result<RecipeAnswer> => ({ ok: true, value: value as RecipeAnswer, usage: null })
export const failed = (code: AiErrorCode): Failure => ({ ok: false, code, message: `Sentence of ${code}.`, usage: null })
