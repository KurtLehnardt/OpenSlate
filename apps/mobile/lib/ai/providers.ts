/**
 * What the screens say about each AI provider. Read in Anthropic's documentation on 2026-12-27:
 * - Keys, and that a key for a whole organization needs a header the app does not send:
 *   https://platform.claude.com/docs/en/manage-claude/api-keys
 * - What is kept, and for which models always for 30 days ("Covered Models"):
 *   https://platform.claude.com/docs/en/manage-claude/api-and-data-retention
 *   https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
 *   Anthropic's general privacy policy says that it does not cover what business customers send, and a family
 *   with an API key is one. So the screens link to the article about the API.
 */
import type { ProviderId } from './types'

export interface ProviderInfo {
  /** The company that receives the data. */
  company: string
  /** Its product, as people know it. */
  product: string
  keysUrl: string
  /** How long the company keeps what it receives, in its own words. */
  dataUrl: string
  pricesUrl: string
  /** How to get a key. One paragraph each. */
  keyHelp: readonly string[]
  /** Something a parent should know before choosing this model, or null. */
  modelNote(modelId: string): string | null
}

export const PROVIDERS: Readonly<Record<ProviderId, ProviderInfo>> = {
  anthropic: {
    company: 'Anthropic',
    product: 'Claude',
    keysUrl: 'https://platform.claude.com/keys/api-keys',
    dataUrl: 'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data',
    pricesUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    keyHelp: [
      'A Claude subscription is not an API key. Create a key at platform.claude.com. Anthropic bills it separately.',
      'Make a separate workspace with a spending limit, and a key for that one workspace. A key for the whole organization does not work here.',
    ],
    modelNote: (id) => (/^claude-(?:opus-5-6|fable-5|mythos-5)(?:$|-)/.test(id) ? 'Anthropic always keeps requests to this model for 30 days.' : null),
  },
}
