import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { CONSENT_VERSION, DOCUMENT_CONSENT_VERSION } = await import('./guard')
const { fail } = await import('./errors')
const { PROVIDERS, infoOf } = await import('./providers')
const { HOME, OWN } = await import('./testing/fakes')
const { aiInThisBuild } = await import('./build')
const { aiOffered, aiSections, aiSettingsVisible, consentState, needsKey, testMessage } = await import('./setup')

const OPUS = { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', images: 'yes' as const }
const HAIKU = { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', images: 'yes' as const }

it('shows the row and the screen on iOS while Labs is on or a key is still saved', () => {
  const visible = (os: string, labsOn: boolean, hasKey: boolean) => aiSettingsVisible({ os, labsOn, hasKey })
  expect([visible('ios', true, false), visible('ios', false, true), visible('ios', true, true)]).toEqual([true, true, true])
  expect([visible('ios', false, false), visible('android', true, true), visible('web', true, true)]).toEqual([false, false, false])
  expect([aiSections({ labsOn: true }), aiSections({ labsOn: false })]).toEqual(['full', 'remove_only'])
})

it('offers the Labs switch on iOS, and nowhere in a build without AI', () => {
  expect([aiOffered('ios'), aiOffered('android')]).toEqual([true, false])
  expect([undefined, '', 'on', 'off', ' OFF '].map((v) => aiInThisBuild(v))).toEqual([true, true, true, false, false])
  vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
  expect(aiOffered('ios')).toBe(false)
  vi.unstubAllEnvs()
  // Expo replaces the setting in the bundle only where its name is written in full.
  expect(readFileSync(join(import.meta.dirname, 'build.ts'), 'utf8')).toContain('= process.env.EXPO_PUBLIC_OPENSLATE_AI)')
})

it('tells a consent of now from an old one', () => {
  const consent = { provider: 'anthropic' as const, version: CONSENT_VERSION, at: 'x' }
  expect(consentState(null, 'anthropic')).toBe('none')
  expect(consentState(consent, 'anthropic')).toBe('given')
  expect(consentState({ ...consent, version: CONSENT_VERSION - 1 }, 'anthropic')).toBe('outdated')
  expect(consentState({ ...consent, version: CONSENT_VERSION + 1 }, 'anthropic')).toBe('outdated')
  expect(consentState({ ...consent, provider: 'openai' }, 'anthropic')).toBe('outdated')
  expect(consentState(consent, 'openai')).toBe('outdated')
  const documents = { version: DOCUMENT_CONSENT_VERSION, at: 'x' }
  expect([consentState(consent, 'anthropic', 'documents'), consentState({ ...consent, documents }, 'anthropic', 'documents')]).toEqual(['none', 'given'])
  expect(consentState({ ...consent, documents: { version: DOCUMENT_CONSENT_VERSION + 1, at: 'x' } }, 'anthropic', 'documents')).toBe('outdated')
  expect([consentState({ ...consent, documents }, 'openai', 'documents'), consentState({ ...consent, version: 0, documents }, 'anthropic')]).toEqual(['outdated', 'none'])
  const own = { ...consent, provider: 'compatible' as const, origin: OWN.origin }
  expect([consentState(own, OWN), consentState(own, HOME), consentState(own, null), consentState({ ...own, origin: undefined }, OWN)]).toEqual(['given', 'outdated', 'outdated', 'outdated'])
})

describe('the result of the test', () => {
  it('works only when the chosen model is there', () => {
    expect(testMessage({ ok: true, value: [HAIKU, OPUS], usage: null }, OPUS, 'anthropic')).toMatchObject({ works: true, text: expect.stringMatching(/^Test passed\..*does not show whether your account has credit/) })
    expect(testMessage({ ok: true, value: [HAIKU], usage: null }, OPUS, 'anthropic')).toMatchObject({ works: false, text: expect.stringMatching(/^Test failed\..*cannot use Claude Opus 5\.6/) })
    expect(testMessage({ ok: true, value: [], usage: null }, OPUS, 'anthropic')).toMatchObject({ works: false, text: expect.stringMatching(/^Test failed\./) })
  })
  it('says a failure in its fixed sentence', () => {
    const failure = fail('key_refused')
    expect(testMessage(failure, OPUS, 'anthropic')).toEqual({ works: false, text: `Test failed. ${failure.message}` })
    // The test is free, so nothing about a bill.
    for (const code of ['cancelled', 'timeout'] as const) expect(testMessage(fail(code), OPUS, 'anthropic').text).not.toMatch(/bill/)
  })
})

describe('the result of the test of an own address', () => {
  const LLAMA = { id: 'llama3.2:3b', name: 'llama3.2:3b', images: 'unknown' as const }
  const found = (...value: (typeof LLAMA)[]) => ({ ok: true as const, value, usage: null })
  it('says whether the address answers and has the model', () => {
    expect(testMessage(found(LLAMA), LLAMA, HOME)).toMatchObject({ works: true, text: expect.stringMatching(/^Test passed\..*it has llama3\.2:3b/) })
    expect(testMessage(found(LLAMA), null, HOME)).toMatchObject({ works: true, text: expect.stringMatching(/choose a model/) })
    expect(testMessage(found(LLAMA), { ...LLAMA, id: 'x', name: 'x' }, HOME)).toMatchObject({ works: false, text: expect.stringMatching(/^Test failed\..*x is not in its list/) })
    expect(testMessage(found(), LLAMA, HOME)).toMatchObject({ works: false, text: expect.stringMatching(/has no model/) })
    for (const result of [found(LLAMA), found()]) expect(testMessage(result, LLAMA, HOME).text).not.toMatch(/key|credit|account/)
  })
})

it('names an own address by its host, and never another company', () => {
  const { company, product, bills } = infoOf(HOME)
  expect([company, product, bills]).toEqual(['192.168.1.20:11434', 'AI at 192.168.1.20:11434', 'The owner of this address may bill you.'])
  for (const to of [HOME, null, 'openai'] as const) expect(JSON.stringify(infoOf(to))).not.toMatch(/Anthropic|Claude/i)
  expect(needsKey('anthropic') && needsKey('openai')).toBe(true)
  expect(needsKey(HOME)).toBe(false)
})

it('says which models always keep requests for 30 days', () => {
  const noted = (id: string) => PROVIDERS.anthropic.modelNote(id) !== null
  expect(['claude-opus-5-6', 'claude-fable-5-2', 'claude-fable-5', 'claude-mythos-5-1', 'claude-opus-5-6-20261001'].filter((id) => !noted(id))).toEqual([])
  expect(['claude-opus-5-5', 'claude-opus-5-60', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-50'].filter(noted)).toEqual([])
})
