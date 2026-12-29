import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, eraseAll } = await import('../db/backup')
const { CONSENT_VERSION } = await import('./guard')
const s = await import('./settings')

const NOW = new Date('2026-12-27T10:00:00.000Z')
let d: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  d = openNodeDriver()
  await runMigrations(d)
})
afterEach(() => d.close())

describe('the gate', () => {
  it('is closed on a new device', async () => {
    expect(await s.readAiGate(d)).toEqual({ labsOn: false, consent: null })
  })

  it('has the switch and the consent of this version of the text', async () => {
    await s.setAiLabs(d, true)
    await s.giveAiConsent(d, 'anthropic', NOW)
    expect(await s.readAiGate(d)).toEqual({ labsOn: true, consent: { provider: 'anthropic', version: CONSENT_VERSION, at: '2026-12-27T10:00:00.000Z' } })
    await s.withdrawAiConsent(d)
    expect(await s.readAiGate(d)).toEqual({ labsOn: true, consent: null })
    await s.setAiLabs(d, false)
    expect(await s.isAiLabsOn(d)).toBe(false)
    expect(await kvGet(d, KV_KEYS.aiLabs)).toBeNull()
  })

  it('stays closed in a build without AI, although the switch is stored as on and a parent agreed', async () => {
    await s.setAiLabs(d, true)
    await s.giveAiConsent(d, 'anthropic', NOW)
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
    expect(await s.isAiLabsOn(d)).toBe(false)
    expect((await s.readAiGate(d)).labsOn).toBe(false)
    vi.unstubAllEnvs()
    expect((await s.readAiGate(d)).labsOn).toBe(true)
  })

  it.each(['true', 'on', '0', ' 1'])('takes the stored switch %j as off', async (value) => {
    await kvSet(d, KV_KEYS.aiLabs, value)
    expect(await s.isAiLabsOn(d)).toBe(false)
  })

  it.each([
    'yes',
    'null',
    '[]',
    '{}',
    '{"provider":"openai","version":1,"at":"2026-12-27T10:00:00.000Z"}',
    '{"provider":"anthropic","version":"1","at":"2026-12-27T10:00:00.000Z"}',
    '{"provider":"anthropic","version":1}',
  ])('takes the stored consent %s as none', async (value) => {
    await kvSet(d, KV_KEYS.aiConsent, value)
    expect(await s.readAiConsent(d)).toBeNull()
  })
})

describe('the provider and the model', () => {
  it('start with Anthropic and its default model', async () => {
    expect(await s.readAiProvider(d)).toBe('anthropic')
    expect(await s.readAiModel(d, 'anthropic')).toEqual(s.DEFAULT_MODELS.anthropic)
    await kvSet(d, KV_KEYS.aiProvider, 'somebody')
    expect(await s.readAiProvider(d)).toBe('anthropic')
  })

  it('keeps a chosen model, and only for its provider', async () => {
    const model = { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', images: true }
    await s.setAiModel(d, 'anthropic', model)
    expect(await s.readAiModel(d, 'anthropic')).toEqual(model)
    await kvSet(d, KV_KEYS.aiModel, JSON.stringify({ ...model, provider: 'openai' }))
    expect(await s.readAiModel(d, 'anthropic')).toEqual(s.DEFAULT_MODELS.anthropic)
  })

  it('another provider asks for the consent again; the same one does not', async () => {
    await s.giveAiConsent(d, 'anthropic', NOW)
    await s.setAiModel(d, 'anthropic', { id: 'claude-haiku-5-5', name: 'x', images: false })
    await s.setAiProvider(d, 'anthropic')
    expect(await s.readAiConsent(d)).not.toBeNull()
    // There is only one provider today. The next one must not inherit anything.
    await s.setAiProvider(d, 'openai' as never)
    expect(await kvGet(d, KV_KEYS.aiConsent)).toBeNull()
    expect(await kvGet(d, KV_KEYS.aiModel)).toBeNull()
    expect(await kvGet(d, KV_KEYS.aiProvider)).toBe('openai')
  })
})

describe('what was used this month', () => {
  beforeEach(() => kvSet(d, KV_KEYS.onboardingComplete, '1'))

  it('is not written once everything was erased, although the request is counted only then', async () => {
    await s.addAiUsage(d, null, NOW)
    await eraseAll(d)
    await s.addAiUsage(d, { inputTokens: 100, outputTokens: 20 }, NOW)
    expect(await kvGet(d, KV_KEYS.aiUsage)).toBeNull()
  })

  it('adds up requests and tokens, and starts again in a new month', async () => {
    expect(await s.readAiUsage(d, NOW)).toEqual({ requests: 0, inputTokens: 0, outputTokens: 0 })
    await s.addAiUsage(d, { inputTokens: 100, outputTokens: 20 }, NOW)
    await s.addAiUsage(d, null, NOW)
    expect(await s.readAiUsage(d, NOW)).toEqual({ requests: 2, inputTokens: 100, outputTokens: 20 })
    const january = new Date('2027-01-15T10:00:00.000Z')
    expect(await s.readAiUsage(d, january)).toEqual({ requests: 0, inputTokens: 0, outputTokens: 0 })
    await s.addAiUsage(d, { inputTokens: 1, outputTokens: 2 }, january)
    expect(await s.readAiUsage(d, january)).toEqual({ requests: 1, inputTokens: 1, outputTokens: 2 })
  })

  it('copes with a stored value that is no number', async () => {
    await kvSet(d, KV_KEYS.aiUsage, '{"month":"2026-12","requests":"many","inputTokens":-3}')
    expect(await s.readAiUsage(d, NOW)).toEqual({ requests: 0, inputTokens: 0, outputTokens: 0 })
  })
})

it('no AI setting is in a backup', () => {
  const keys = Object.values(KV_KEYS).filter((k) => k.startsWith('ai.') || k === 'labs.ai')
  expect(keys.sort()).toEqual(['ai.consent', 'ai.keySaved.anthropic', 'ai.model', 'ai.provider', 'ai.source', 'ai.usage', 'labs.ai'])
  expect(BACKUP_KV_KEYS.filter((k) => (keys as string[]).includes(k))).toEqual([])
})
