/**
 * A stand-in for the openslate-foundation-models module: a test decides what the device can do and what the model answers.
 * It is as strict as the real one: one request at a time, and a cancelled request answers `cancelled` at once.
 */
import type { ModelFailure, ModelOutcome, ModelState, ModelStatus, OnDeviceModelModule } from '../../modules/openslate-foundation-models'

/** An answer in the form of the native schema that breaks no rule. */
export const MODEL_RECIPE = {
  title: 'Spinach omelette',
  description: 'A quick omelette.',
  servings: 2,
  ingredients: [
    { amount: '4', unit: '', item: 'eggs' },
    { amount: '2', unit: 'cups', item: 'spinach' },
    { amount: '1', unit: 'tbsp', item: 'olive oil' },
  ],
  steps: ['Beat the eggs.', 'Heat the oil in a pan.', 'Cook the spinach in it until wilted.', 'Pour in the eggs and cook until set.'],
  end: 'end',
}

export class FakeModel implements OnDeviceModelModule {
  language = true
  readonly asked: Array<{ id: number; instructions: string; prompt: string; limitSeconds: number }> = []
  readonly cancelled: number[] = []
  /** How often somebody asked whether the model is there. */
  statusAsked = 0
  private waiting: { id: number; tell: (outcome: ModelOutcome) => void } | null = null

  constructor(public state: ModelState = 'available') {}

  statusAsync = async (): Promise<ModelStatus> => {
    this.statusAsked++
    return { state: this.state, language: this.language, contextSize: 4096, variant: '' }
  }
  writeRecipeAsync = (id: number, instructions: string, prompt: string, limitSeconds: number): Promise<ModelOutcome> => {
    if (this.waiting) return Promise.resolve({ failure: 'busy' })
    this.asked.push({ id, instructions, prompt, limitSeconds })
    return new Promise((tell) => (this.waiting = { id, tell }))
  }
  cancelAsync = async (id: number): Promise<void> => {
    this.cancelled.push(id)
    if (this.waiting?.id === id) this.fail('cancelled')
  }

  answer(recipe: object): void {
    this.settle({ json: JSON.stringify(recipe) })
  }
  fail(failure: ModelFailure): void {
    this.settle({ failure })
  }
  private settle(outcome: ModelOutcome): void {
    this.waiting?.tell(outcome)
    this.waiting = null
  }
}
