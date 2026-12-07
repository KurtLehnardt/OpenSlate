/**
 * Decide what to do when the AI photo scan did not produce a recipe.
 *
 * The reported bug: scanning a recipe from a photo failed outright whenever the
 * AI was unavailable (no key configured, monthly allowance used up, provider
 * down). The local OCR path needs none of that, so every AI failure except a
 * problem with the user's own session or household falls back to it.
 */

export type FallbackReason =
  | 'ai_not_configured'
  | 'ai_quota'
  | 'ai_no_recipe'
  | 'ai_unavailable'

export interface FallbackDecision {
  /** Run the on-device OCR path automatically. */
  fallback: boolean
  reason?: FallbackReason
  /** Short user-facing text; when `fallback` is false it is the error to show. */
  message: string
}

export interface AiScanOutcome {
  /** `error` string from the server action, if any. */
  error?: string | null
  /** The server action threw or the request failed (offline, 5xx, body too large). */
  thrown?: boolean
}

export function decideScanFallback(outcome: AiScanOutcome): FallbackDecision {
  const error = (outcome.error ?? '').trim()

  if (!error && !outcome.thrown) return { fallback: false, message: '' }

  // The user's own situation: OCR would save into a household they cannot write to.
  if (/not authenticated|not a member/i.test(error)) {
    return { fallback: false, message: error }
  }

  if (outcome.thrown && !error) {
    return {
      fallback: true,
      reason: 'ai_unavailable',
      message: 'The AI scan could not be reached. Reading the photo on this device instead.',
    }
  }
  if (/no recipe found/i.test(error)) {
    return {
      fallback: true,
      reason: 'ai_no_recipe',
      message: 'The AI scan found no recipe in the photo. Reading the text on this device instead.',
    }
  }
  if (/not configured|api[_ -]?key|no ai provider|base[_ ]?url/i.test(error)) {
    return {
      fallback: true,
      reason: 'ai_not_configured',
      message: 'AI scanning is not set up. Reading the photo on this device instead.',
    }
  }
  if (/limit|quota|allowance|used (?:up|all)|plan|upgrade|exceeded/i.test(error)) {
    return {
      fallback: true,
      reason: 'ai_quota',
      message: 'AI scans are used up for now. Reading the photo on this device instead.',
    }
  }
  return {
    fallback: true,
    reason: 'ai_unavailable',
    message: 'The AI scan is unavailable. Reading the photo on this device instead.',
  }
}
