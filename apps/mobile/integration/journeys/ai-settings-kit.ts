/**
 * What the journeys of "AI with your own key" share. The provider is a fake route: nothing here reaches the network,
 * and the key is not one.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import type { FakeModel } from '../../components/testing/fake-model'
import type { FakeSpeech } from '../../components/testing/fake-speech'
import { AI_SECURE_KEYS, SECURE_KEYS } from '../../lib/db/kv'
import { renderApp, type App } from '../harness/app'
import { seedHousehold } from '../harness/seed'
import { world } from '../harness/world'

/** Not a key. It only has the form of one. */
export const KEY = 'sk-ant-dummy-not-a-real-key-0000'
export const PIN = '2468'
const salt = new Uint8Array(16).fill(7)
const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`
export const ROW = 'AI with your own key'
export const KEY_NAME = AI_SECURE_KEYS[0]

export interface Asked {
  url: string
  method: string
  headers: Record<string, string>
  body?: unknown
}
export interface Fake {
  app: App
  asked: Asked[]
  /** Set `hold.on` and the provider does not answer until the test calls `hold.answer`. */
  hold: { on: boolean; answer?: (r: Response) => void }
  /** The answer to a request that uses a model (`/v1/messages`). */
  reply: (body: MessagesBody) => Response
}
/** What is sent to `/v1/messages`, as far as the journeys look at it. */
export interface MessagesBody {
  model: string
  system: string
  messages: Array<{ content: string }>
}
export interface Dish {
  title: string
  ingredients?: string[]
  tags?: string[]
}

/** An answer of the Messages API. A string is the text as it is. */
export const answerOf = (value: unknown, over: object = {}) =>
  new Response(
    JSON.stringify({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], usage: { input_tokens: 3000, output_tokens: 900 }, ...over }),
    { status: 200 }
  )

const model = (id: string, name: string) => ({ type: 'model', id, display_name: name, capabilities: { structured_outputs: { supported: true }, image_input: { supported: true } } })
const MODELS = () => new Response(JSON.stringify({ data: [model('claude-opus-5-6', 'Claude Opus 5.6'), model('claude-haiku-5-5', 'Claude Haiku 5.5')], has_more: false }), { status: 200 })

/**
 * A phone of a household with a parent, Mom, and a child, Bo. `who` is the profile that is chosen on it. `settings` are
 * the household's, and `appleModel`, `speech`, `textRecognition` and `sharedItems` are stand-ins for the native modules.
 */
export async function launch({ pin = true, mode = 'personal' as 'personal' | 'shared', kv = {} as Record<string, string>, key = null as string | null, who = 'Mom' as 'Mom' | 'Bo', recipes = [] as Dish[], pantry = [] as string[], settings = undefined as unknown, appleModel = null as FakeModel | null, speech = null as FakeSpeech | null, textRecognition = null as object | null, sharedItems = null as object | null } = {}): Promise<Fake> {
  const app = await renderApp({
    device: mode === 'shared' ? 'ipad' : 'iphone',
    natives: (w) => {
      if (appleModel) w.nativeModules.OpenSlateFoundationModels = appleModel
      if (speech) w.nativeModules.OpenSlateSpeech = speech
      if (textRecognition) w.nativeModules.OpenSlateTextRecognition = textRecognition
      if (sharedItems) w.nativeModules.OpenSlateSharedItems = sharedItems
    },
    seed: async (ctx) => {
      await seedHousehold(ctx)
      for (const [k, v] of Object.entries({ 'device.mode': mode, ...kv })) await ctx.driver.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [k, v])
      if (settings !== undefined) await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify(settings)])
      const household = (await ctx.repos.households.get())!
      for (const [i, dish] of recipes.entries()) {
        const ingredients = (dish.ingredients ?? [`thing${i}`]).map((item) => ({ item, quantity: '1', unit: 'cup' }))
        await ctx.repos.recipes.create({ id: `dish-${i}`, household_id: household.id, title: dish.title, description: null, ingredients, instructions: [], tags: dish.tags ?? [], source: 'manual' })
      }
      for (const name of pantry) await ctx.repos.pantry.upsert({ household_id: household.id, name })
      // After the reset of a fresh install, which clears the Keychain.
      if (pin) world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
      if (key) world().keychain.set(KEY_NAME, key)
      if (key) await ctx.driver.run("INSERT OR REPLACE INTO kv (key, value) VALUES ('ai.keySaved.anthropic', '1')")
      await ctx.driver.run("UPDATE kv SET value = (SELECT id FROM members WHERE name = ?) WHERE key = 'current_member_id'", [who])
    },
  })
  // The calendar behind the settings finishes its own work, which has nothing to do with these journeys.
  await app.advance(30_000)
  const fake: Fake = { app, asked: [], hold: { on: false }, reply: () => answerOf({ choices: [] }) }
  app.natives.fetchRoutes.push(({ url, method, headers, body }) => {
    // Only lib/ai/anthropic.ts may name the host (lib/no-cloud-code.test.ts). The first journey checks the whole address.
    if (!new URL(url).pathname.startsWith('/v1/')) return undefined
    fake.asked.push({ url, method, headers, body })
    return fake.hold.on ? new Promise<Response>((resolve) => (fake.hold.answer = resolve)) : url.includes('/v1/messages') ? fake.reply(JSON.parse(String(body)) as MessagesBody) : MODELS()
  })
  return fake
}

export const consent = (over: object = {}) => ({ 'labs.ai': '1', 'ai.consent': JSON.stringify({ provider: 'anthropic', version: 2, at: '2026-12-01T10:00:00.000Z', ...over }) })
export const kv = (app: App, key: string) => app.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value ?? null

/** Enters the PIN when the pad is up, and says whether it was. */
export async function pinIfAsked(app: App): Promise<boolean> {
  await app.advance(1000)
  if (!app.screen.queryByLabel('Unlock')) return false
  for (const digit of PIN) await app.press(digit)
  await app.press('Unlock')
  await app.advance(1000)
  return true
}
export const openSettings = async (app: App) => {
  await app.navigate('/settings/ai')
  await pinIfAsked(app)
}
