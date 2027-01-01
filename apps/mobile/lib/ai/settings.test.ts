import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS, eraseAll } = await import('../db/backup')
const { CONSENT_VERSION, DOCUMENT_CONSENT_VERSION } = await import('./guard')
const { HOME, OWN, addressOf } = await import('./testing/fakes')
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

  it('keeps the consent for documents beside the one for recipes, for the same receiver only', async () => {
    const at = NOW.toISOString()
    const documents = { version: DOCUMENT_CONSENT_VERSION, at }
    await s.giveAiConsent(d, 'anthropic', NOW, 'documents')
    expect(await s.readAiConsent(d)).toEqual({ provider: 'anthropic', version: 0, at, documents })
    await s.giveAiConsent(d, 'anthropic', NOW)
    expect(await s.readAiConsent(d)).toEqual({ provider: 'anthropic', version: CONSENT_VERSION, at, documents })
    await s.giveAiConsent(d, 'anthropic', NOW, 'documents')
    expect(await s.readAiConsent(d)).toEqual({ provider: 'anthropic', version: CONSENT_VERSION, at, documents })
    await s.giveAiConsent(d, 'openai', NOW)
    expect(await s.readAiConsent(d)).toEqual({ provider: 'openai', version: CONSENT_VERSION, at })
    await s.giveAiConsent(d, 'openai', NOW, 'documents')
    await s.withdrawAiConsent(d)
    expect(await s.readAiConsent(d)).toBeNull()
  })

  it('does not take a damaged consent for documents', async () => {
    for (const documents of ['yes', null, { version: '1', at: 'x' }, { version: 1 }]) {
      await kvSet(d, KV_KEYS.aiConsent, JSON.stringify({ provider: 'anthropic', version: CONSENT_VERSION, at: 'x', documents }))
      expect(await s.readAiConsent(d)).toEqual({ provider: 'anthropic', version: CONSENT_VERSION, at: 'x' })
    }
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
    '{"provider":"somebody","version":1,"at":"2026-12-27T10:00:00.000Z"}',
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
    const model = { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', images: 'yes' as const }
    await s.setAiModel(d, 'anthropic', model)
    expect(await s.readAiModel(d, 'anthropic')).toEqual(model)
    await kvSet(d, KV_KEYS.aiModel, JSON.stringify({ ...model, provider: 'openai' }))
    expect(await s.readAiModel(d, 'anthropic')).toEqual(s.DEFAULT_MODELS.anthropic)
  })

  it.each([
    ['anthropic', true, 'yes'],
    ['anthropic', false, 'no'],
    ['anthropic', 'no', 'no'],
    ['openai', false, 'unknown'],
    ['openai', 'yes', 'yes'],
    ['openai', 'maybe', 'unknown'],
    ['openai', undefined, 'unknown'],
  ] as const)('a model of %s that was stored with images: %j reads photos: %s', async (provider, images, expected) => {
    await kvSet(d, KV_KEYS.aiModel, JSON.stringify({ provider, id: 'a-model', name: 'A model', images }))
    expect((await s.readAiModel(d, provider)).images).toBe(expected)
  })

  it('another provider asks for the consent again; the same one does not', async () => {
    await s.giveAiConsent(d, 'anthropic', NOW)
    await s.setAiModel(d, 'anthropic', { id: 'claude-haiku-5-5', name: 'x', images: 'no' })
    await s.setAiProvider(d, 'anthropic')
    expect(await s.readAiConsent(d)).not.toBeNull()
    // The next one must not inherit anything.
    await s.setAiProvider(d, 'openai')
    expect(await kvGet(d, KV_KEYS.aiConsent)).toBeNull()
    expect(await kvGet(d, KV_KEYS.aiModel)).toBeNull()
    expect(await kvGet(d, KV_KEYS.aiProvider)).toBe('openai')
  })
})

describe('an address of the family’s own', () => {
  const OTHER_PATH = addressOf('https://ai.example.org/v2')
  const MODEL = { id: 'a-model', name: 'a-model', images: 'unknown' as const }
  beforeEach(() => s.setAiProvider(d, 'compatible'))
  /** Everything a parent sets up for an address. */
  async function setUp(to = OWN) {
    await s.setAiLabs(d, true)
    await s.setAiAddress(d, to)
    await s.giveAiConsent(d, to, NOW)
    await s.setAiModel(d, 'compatible', MODEL)
    await s.simplifyAnswerForm(d, to, MODEL.id)
  }

  it('is nobody until it is saved, and then the receiver', async () => {
    expect(await s.readAiReceiver(d)).toBeNull()
    expect(await s.readAiGate(d)).toEqual({ labsOn: false, consent: null })
    await setUp()
    expect(await s.readAiReceiver(d)).toEqual(OWN)
    expect(await s.readAiGate(d)).toEqual({
      labsOn: true,
      consent: { provider: 'compatible', version: CONSENT_VERSION, at: NOW.toISOString(), origin: 'https://ai.example.org' },
      own: { address: OWN, simpler: { model: 'a-model', form: 'json' } },
    })
    await s.setAiProvider(d, 'openai')
    expect(await s.readAiReceiver(d)).toBe('openai')
    expect((await s.readAiGate(d)).own).toBeUndefined()
  })

  it('has no model until one is chosen', async () => {
    await s.setAiAddress(d, OWN)
    expect(await s.readAiModel(d, OWN)).toBeNull()
    expect(await s.readAiModel(d, 'openai')).toEqual(s.DEFAULT_MODELS.openai)
    await s.setAiModel(d, 'compatible', MODEL)
    expect(await s.readAiModel(d, OWN)).toEqual(MODEL)
  })

  it.each(['http://ai.example.org/v1', 'https://x@ai.example.org/v1', 'ai.example.org', ''])('that is stored as %j and may not be used counts as none', async (stored) => {
    await setUp()
    await kvSet(d, KV_KEYS.aiAddress, stored)
    expect(await s.readAiAddress(d)).toBeNull()
    expect(await s.readAiReceiver(d)).toBeNull()
    expect((await s.readAiGate(d)).own).toBeUndefined()
  })

  it.each([
    ['another host', HOME],
    ['another port', addressOf('https://ai.example.org:8443/openai/v1')],
    ['the same host without encryption', { ...OWN, base: 'http://ai.local/v1', origin: 'http://ai.local' }],
  ])('%s asks for the consent and the model again', async (_name, next) => {
    await setUp()
    await s.setAiAddress(d, next)
    expect(await s.readAiConsent(d)).toBeNull()
    expect(await s.readAiModel(d, next)).toBeNull()
    expect(await kvGet(d, KV_KEYS.aiAnswerForm)).toBeNull()
  })

  it('another path on the same host keeps the consent, and the same address keeps everything', async () => {
    await setUp()
    await s.setAiAddress(d, OWN)
    expect(await s.readAiModel(d, OWN)).toEqual(MODEL)
    await s.setAiAddress(d, OTHER_PATH)
    expect(await s.readAiConsent(d)).not.toBeNull()
    expect(await s.readAiModel(d, OTHER_PATH)).toBeNull()
  })

  it('goes with everything that belongs to it', async () => {
    await setUp()
    await s.setAiAddress(d, null)
    const left = (await d.all<{ key: string }>("SELECT key FROM kv WHERE key LIKE 'ai.%'")).map((r) => r.key)
    expect(left).toEqual(['ai.provider'])
  })

  it('leaves the consent of a company alone', async () => {
    await s.setAiProvider(d, 'anthropic')
    await s.giveAiConsent(d, 'anthropic', NOW)
    await s.setAiAddress(d, HOME)
    expect(await s.readAiConsent(d)).toMatchObject({ provider: 'anthropic' })
  })

  it('is asked for JSON in a simpler way each time it does not know the last one, for this model and address only', async () => {
    await s.setAiAddress(d, OWN)
    const simpler = async () => (await s.readAiGate(d)).own?.simpler
    expect(await simpler()).toBeNull()
    for (const form of ['json', 'text', 'text']) {
      await s.simplifyAnswerForm(d, OWN, 'a-model')
      expect(await simpler()).toEqual({ model: 'a-model', form })
    }
    await s.simplifyAnswerForm(d, HOME, 'a-model')
    await s.simplifyAnswerForm(d, OWN, 'another')
    expect(await simpler()).toEqual({ model: 'another', form: 'json' })
    await kvSet(d, KV_KEYS.aiAnswerForm, '{"model":"another","form":"poem"}')
    expect(await simpler()).toBeNull()
  })
})

it('a consent from before there were addresses still counts for Anthropic', async () => {
  await kvSet(d, KV_KEYS.aiConsent, '{"provider":"anthropic","version":1,"at":"2026-12-01T10:00:00.000Z"}')
  const { isConsentFor } = await import('./guard')
  const consent = (await s.readAiConsent(d))!
  expect([isConsentFor(consent, 'anthropic'), isConsentFor(consent, 'openai'), isConsentFor(consent, OWN)]).toEqual([true, false, false])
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
  expect(keys.sort()).toEqual(['ai.address', 'ai.answerForm', 'ai.consent', 'ai.keySaved.anthropic', 'ai.keySaved.compatible', 'ai.keySaved.openai', 'ai.model', 'ai.provider', 'ai.source', 'ai.usage', 'labs.ai'])
  expect(BACKUP_KV_KEYS.filter((k) => (keys as string[]).includes(k))).toEqual([])
})
