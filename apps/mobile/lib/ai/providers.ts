/**
 * What the screens say about each AI provider. Read in Anthropic's documentation on 2026-12-27:
 * - Keys, and that a key for a whole organization needs a header the app does not send:
 *   https://platform.claude.com/docs/en/manage-claude/api-keys
 * - What is kept, and for which models always for 30 days ("Covered Models"):
 *   https://platform.claude.com/docs/en/manage-claude/api-and-data-retention
 *   https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
 *   Anthropic's general privacy policy says that it does not cover what business customers send, and a family
 *   with an API key is one. So the screens link to the article about the API.
 *
 * Read in OpenAI's documentation on 2026-12-29:
 * - What is kept, for how long, and that it is not used for training: https://developers.openai.com/api/docs/guides/your-data
 * - Prices: https://developers.openai.com/api/docs/pricing
 *
 * About an address of the family's own nothing is known but its host, so the words name the host and promise nothing.
 */
import type { CompanyId, ProviderId, Receiver } from './types'

export interface ProviderInfo {
  /** Who receives the data: the company, or the host of an own address. */
  company: string
  /** What answers, as people know it. "Ask ..." and "Written by ..." come before it. */
  product: string
  /** Who that is, after the name in the consent text. */
  whoIsThat: string
  /** Who sends a bill, as a whole sentence. */
  bills: string
  /** What the receiver says about the data it keeps, for the consent text. */
  keeps: string
  /** Null where nobody knows a page. */
  links: { keys: { label: string; url: string }; data: string; prices: string } | null
  /** How to get a key. One paragraph each. */
  keyHelp: readonly string[]
  /** Where a key can be made invalid. */
  keyEndsAt: string
  /** Something a parent should know before choosing this model, or null. */
  modelNote(modelId: string): string | null
}

export const PROVIDERS: Readonly<Record<CompanyId, ProviderInfo>> = {
  anthropic: {
    company: 'Anthropic',
    product: 'Claude',
    whoIsThat: 'the company that runs Claude',
    bills: 'Anthropic bills you.',
    keeps: 'It says that it deletes what it received within 30 days, and that it can keep it longer in some cases, for example to enforce its rules or when the law asks for it.',
    links: {
      keys: { label: 'Open platform.claude.com', url: 'https://platform.claude.com/keys/api-keys' },
      data: 'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data',
      prices: 'https://platform.claude.com/docs/en/about-claude/pricing',
    },
    keyHelp: [
      'A Claude subscription is not an API key. Create a key at platform.claude.com. Anthropic bills it separately.',
      'Make a separate workspace with a spending limit, and a key for that one workspace. A key for the whole organization does not work here.',
    ],
    keyEndsAt: 'in the Claude Console',
    modelNote: (id) => (/^claude-(?:opus-5-6|fable-5|mythos-5)(?:$|-)/.test(id) ? 'Anthropic always keeps requests to this model for 30 days.' : null),
  },
  openai: {
    company: 'OpenAI',
    product: 'OpenAI',
    whoIsThat: 'the company that runs ChatGPT',
    bills: 'OpenAI bills you.',
    keeps: 'It says that it keeps what it received for up to 30 days, and longer when the law asks for it or to protect itself or others from harm.',
    links: {
      keys: { label: 'Open platform.openai.com', url: 'https://platform.openai.com/settings/organization/api-keys' },
      data: 'https://developers.openai.com/api/docs/guides/your-data',
      prices: 'https://developers.openai.com/api/docs/pricing',
    },
    keyHelp: ['A ChatGPT subscription is not an API key. Create a key at platform.openai.com. OpenAI bills it separately.', 'Make a separate project with a spending limit, and a key for that project.'],
    keyEndsAt: 'at platform.openai.com',
    modelNote: () => null,
  },
}

/** How the providers are named where one is chosen. */
export const PROVIDER_LABELS: Readonly<Record<ProviderId, { label: string; hint: string | null }>> = {
  anthropic: { label: 'Anthropic (Claude)', hint: null },
  openai: { label: 'OpenAI', hint: null },
  compatible: { label: 'Own address', hint: 'A service that speaks the OpenAI format, or a computer at home.' },
}

/** The words for a receiver. Null: an own address is chosen, but none is saved yet. */
export function infoOf(to: Receiver | null): ProviderInfo {
  if (typeof to === 'string') return PROVIDERS[to]
  const host = to?.host ?? 'your address'
  return {
    company: host,
    product: `AI at ${host}`,
    whoIsThat: 'the address you entered',
    bills: 'The owner of this address may bill you.',
    keeps: `Whoever runs ${host} may keep it, use it or pass it on, depending on their terms.`,
    links: null,
    keyHelp: ['If the service gave you a key, paste it here. A computer at home often needs none.'],
    keyEndsAt: 'at the service that gave it to you',
    modelNote: () => null,
  }
}
