/** The consent text against what is really sent (docs/specs/recipe-ideas.md, 9.4). */
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { CONSENT_VERSION, createAiGuard } = await import('./guard')
const { consentText, examplePreviews } = await import('./consent')
const { PHOTO_PROMPT, promptFor } = await import('./payload')
const { DUMMY_KEY, OPEN_GATE, PHOTO, PLAN, RECIPE, fakeFetch, message } = await import('./testing/fakes')
import type { Sent } from './testing/fakes'
import type { PlanPayload, RecipePayload } from './types'

const text = consentText('anthropic')
const lines = text.sections.flatMap((s) => s.lines)
const allText = [text.title, text.intro, ...text.sections.flatMap((s) => [s.heading, ...s.lines.map((l) => l.text), s.after ?? '']), ...text.notes].join('\n')
const live = () => new AbortController().signal

/** Parts of a request that hold nothing of the family and that the line about the instructions speaks of. */
const FIXED_BODY: Record<string, string> = { model: 'request.model', system: 'request.instructions', max_tokens: 'request.instructions', output_config: 'request.instructions' }
const FIXED_HEADERS = ['accept', 'anthropic-version', 'cache-control', 'content-type']
/**
 * What iOS adds to every request of expo/fetch. A fake fetch does not see it. It was read with the request of
 * ExpoURLSessionTask.swift, URLSession and a local server on macOS: Accept-Language holds the languages of the
 * device, and User-Agent the name and version of the app and the versions of CFNetwork and Darwin.
 */
const ADDED_BY_THE_SYSTEM = ['system.accept-language', 'system.user-agent']

function leaves(value: unknown, path: string): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => leaves(v, path))
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`))
  return [path]
}

/** Every part of one request, under a name. A part nobody has thought of yet gets a name that no line covers. */
function partsOf(task: string, { url, init }: Sent): string[] {
  const parts = Object.keys(init.headers).flatMap((h) => (h.toLowerCase() === 'authorization' ? ['request.key'] : FIXED_HEADERS.includes(h.toLowerCase()) ? [] : [`header.${h}`]))
  if (new URL(url).search !== '' && !url.endsWith('?limit=1000')) parts.push('url.search')
  if (init.body === undefined) return parts
  const body = JSON.parse(init.body as string) as Record<string, unknown>
  for (const key of Object.keys(body)) if (key !== 'messages') parts.push(FIXED_BODY[key] ?? `body.${key}`)
  for (const m of body.messages as Array<{ role: string; content: unknown }>) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content as Array<{ type: string; text?: string }>)
    for (const b of blocks) {
      if (b.type === 'image') parts.push(`${task}.image`)
      else if (b.text === PHOTO_PROMPT) parts.push('request.instructions')
      else {
        const found = /^<data>\n(.*)\n<\/data>\n<wish>\n(.*)\n<\/wish>$/.exec(b.text ?? '')
        if (found) parts.push(...leaves(JSON.parse(found[1]), task), `${task}.wish`)
        else parts.push(`${task}.${b.type}`)
      }
    }
  }
  return parts
}

async function sentBy(plan: PlanPayload = PLAN, recipe: RecipePayload = RECIPE) {
  const { fetchImpl, sent } = fakeFetch(message({}))
  const guard = createAiGuard({ fetchImpl, keys: { read: async () => DUMMY_KEY }, readGate: async () => OPEN_GATE })
  const writer = guard.writer('anthropic', 'claude-opus-5-6')
  await writer.generateJson('plan', plan, live())
  await writer.generateJson('recipe', recipe, live())
  await writer.readPhoto!(PHOTO, live())
  await guard.listModels('anthropic', live())
  expect(sent).toHaveLength(4)
  return sent
}
const TASKS = ['plan', 'recipe', 'photo', 'models']

describe('the consent text', () => {
  it('names every part of every request, and nothing that is not sent', async () => {
    const sent = await sentBy()
    const parts = new Set(sent.flatMap((s, i) => partsOf(TASKS[i], s)))
    expect([...parts, ...ADDED_BY_THE_SYSTEM].sort()).toEqual([...new Set(lines.flatMap((l) => l.covers))].sort())
  })

  it('would miss a field that is sent and not named', () => {
    const sent = { url: 'https://example.org/v1/messages', init: { headers: { 'X-Household': 'x' }, body: JSON.stringify({ metadata: 1, messages: [{ role: 'user', content: '<data>\n{"recipes":[{"notes":"x"}]}\n</data>\n<wish>\nx\n</wish>' }] }) } } as unknown as Sent
    expect(partsOf('plan', sent)).toEqual(['header.X-Household', 'body.metadata', 'plan.recipes.notes', 'plan.wish'])
  })

  it('names the languages, the app and the system, which the device adds to every request', () => {
    expect(allText).toMatch(/every request: the languages it is set to, this app's name and version, and versions of its system/)
    expect(allText).toContain('OpenSlate sends only the key, together with what your device adds to every request.')
  })

  it('says rightly that showing the models and testing the key sends only the key', async () => {
    const sent = (await sentBy())[3]
    expect(sent.init.method).toBe('GET')
    expect(partsOf('models', sent)).toEqual(['request.key'])
  })

  it('says rightly that the instructions are the same for every family', async () => {
    const other = await sentBy(
      { recipes: [{ alias: 'r1', title: 'Curry', mainIngredient: 'lentils', tags: [], ingredientsOnHand: 0 }], fill: [{ weekday: 'friday', meal: 'lunch' }], wish: '' },
      { use: ['rice'], leaveOut: ['egg'], diets: ['vegan'], wish: '' }
    )
    const fixed = (all: Sent[]) => all.slice(0, 3).map((s) => ({ ...(JSON.parse(s.init.body as string) as object), messages: null }))
    expect(fixed(other)).toEqual(fixed(await sentBy()))
  })

  it('says that diets and foods to leave out can be about health, in bold', () => {
    expect(lines.filter((l) => l.strong).map((l) => l.covers)).toEqual([['recipe.diets', 'recipe.leaveOut']])
    expect(allText).toContain('allergies or health')
  })

  it('names the company, the bill, the way back and the names in titles', () => {
    for (const words of ['Send recipe data to Anthropic?', 'bills your account', 'withdraw this consent at any time', 'If a name is in them', "OpenSlate's developer receives nothing", 'within 30 days']) expect(allText).toContain(words)
  })

  it('shows as preview exactly the text of real requests', async () => {
    const [plan] = await sentBy()
    const body = JSON.parse(plan.init.body as string) as { system: string; messages: Array<{ content: string }> }
    const prompt = promptFor('plan', PLAN)
    expect([body.system, body.messages[0].content]).toEqual([prompt.system, prompt.user])
    const previews = examplePreviews()
    expect(previews.map((p) => p.heading)).toEqual(['To change your plan', 'To write a new recipe', 'To find the foods in a photo, sent with the photo'])
    expect(previews[0].text.startsWith(prompt.system)).toBe(true)
    expect(previews[0].text).toContain('"ingredientsOnHand":4')
    expect(previews[1].text).toContain('"leaveOut":["peanut"]')
    // The photo request has the photo and one text, and no other instructions.
    const photo = JSON.parse((await sentBy())[2].init.body as string) as { system?: string; messages: Array<{ content: Array<{ type: string; text?: string }> }> }
    expect(photo.system).toBeUndefined()
    expect(photo.messages.flatMap((m) => m.content).filter((b) => b.type !== 'image')).toEqual([{ type: 'text', text: previews[2].text }])
  })
})

/**
 * Whoever agreed to a text agreed to that text. When this fails, the text or the parts of a request changed: raise
 * CONSENT_VERSION in guard.ts, so that everybody is asked again, and add a line here. Only a version that no
 * released app has shown may be changed in place.
 */
const SHOWN: Record<number, string> = {
  1: '46792401332d89f3',
}
it('a changed text has a new CONSENT_VERSION', () => {
  expect(createHash('sha256').update(JSON.stringify(text)).digest('hex').slice(0, 16)).toBe(SHOWN[CONSENT_VERSION])
  expect(Math.max(...Object.keys(SHOWN).map(Number))).toBe(CONSENT_VERSION)
})
