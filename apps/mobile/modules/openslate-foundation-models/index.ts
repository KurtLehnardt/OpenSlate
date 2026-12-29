/**
 * JS side of the OpenSlate module for Apple's on-device language model (iOS only, Foundation Models).
 *
 * `getOnDeviceModel()` is null when the native module is not in the app: Expo Go, Android, the web, and unit
 * tests. Use it through lib/ai/apple.ts, which writes the question and reads the answer.
 */
import { requireOptionalNativeModule } from 'expo'

/** `unsupported`: before iOS 26. `notEligible`: a device without Apple Intelligence. `notReady`: the model is still loading. */
export type ModelState = 'available' | 'unsupported' | 'notEligible' | 'notEnabled' | 'notReady'

export interface ModelStatus {
  state: ModelState
  /** The model knows the language this app runs in. */
  language: boolean
  /** Tokens for the question and the answer together. 0 when the model is not available. */
  contextSize: number
  /** Apple's name of the model, from iOS 27 on, otherwise empty. */
  variant: string
}

/** Apple's own error texts can hold words of the request, so only the kind of error comes out of the module. */
export type ModelFailure = 'busy' | 'cancelled' | 'timeout' | 'tooLong' | 'refused' | 'language' | 'notAvailable' | 'invalid' | 'failed'

/** `json` has the form of the native schema. Nobody has checked what it says. */
export type ModelOutcome = { json: string; failure?: undefined } | { failure: ModelFailure; json?: undefined }

export interface OnDeviceModelModule {
  statusAsync(): Promise<ModelStatus>
  /** One request at a time: a second one is `busy`, also for a moment after a cancel. */
  writeRecipeAsync(id: number, instructions: string, prompt: string, limitSeconds: number): Promise<ModelOutcome>
  /** Stops the request with this id. Its promise then answers `cancelled`. */
  cancelAsync(id: number): Promise<void>
}

let cached: OnDeviceModelModule | null | undefined

/** The native module, or null when this build does not contain it. Never throws. */
export function getOnDeviceModel(): OnDeviceModelModule | null {
  if (cached !== undefined) return cached
  try {
    cached = requireOptionalNativeModule<OnDeviceModelModule>('OpenSlateFoundationModels')
  } catch {
    cached = null
  }
  return cached
}
