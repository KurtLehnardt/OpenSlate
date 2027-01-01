/** The consent text against what is really sent (docs/specs/recipe-ideas.md, 9.4). */
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { CONSENT_VERSION, DOCUMENT_CONSENT_VERSION, createAiGuard } = await import('./guard')
const { consentText, examplePreviews } = await import('./consent')
const { photoPrompt, promptFor } = await import('./payload')
const { FLYER, HOME, OWN, PHOTO, PLAN, RECIPE, SERVICES, fakeFetch, openGate } = await import('./testing/fakes')
import type { FakeService, Sent } from './testing/fakes'
import { providerOf, type ConsentKind, type PlanPayload, type Receiver, type RecipePayload } from './types'

const linesOf = (to: Receiver, kind?: ConsentKind) => consentText(to, kind).sections.flatMap((s) => s.lines)
const wordsOf = (to: Receiver, kind?: ConsentKind) => {
  const text = consentText(to, kind)
  return [text.title, text.intro, ...text.sections.flatMap((s) => [s.heading, ...s.lines.map((l) => l.text), s.after ?? '']), ...text.notes].join('\n')
}
const live = () => new AbortController().signal

/** Parts of a request that hold nothing of the family and that the line about the instructions speaks of. */
const FIXED_BODY: Record<string, string> = {
  model: 'request.model',
  ...Object.fromEntries(['system', 'max_tokens', 'max_completion_tokens', 'store', 'output_config', 'response_format'].map((k) => [k, 'request.instructions'])),
}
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

/** The questions about a photo. */
const INSTRUCTIONS = (['photo', 'recipe_photo', 'document_photo'] as const).flatMap((task) => [photoPrompt(task, 'anthropic'), photoPrompt(task, 'compatible')])

/** Every part of one request, under a name. A part nobody has thought of yet gets a name that no line covers. */
function partsOf(task: string, { url, init }: Sent): string[] {
  const parts = Object.keys(init.headers).flatMap((h) => (h.toLowerCase() === 'authorization' ? ['request.key'] : FIXED_HEADERS.includes(h.toLowerCase()) ? [] : [`header.${h}`]))
  if (new URL(url).search !== '' && !url.endsWith('?limit=1000')) parts.push('url.search')
  if (init.body === undefined) return parts
  const body = JSON.parse(init.body as string) as Record<string, unknown>
  for (const key of Object.keys(body)) if (key !== 'messages') parts.push(FIXED_BODY[key] ?? `body.${key}`)
  for (const m of body.messages as Array<{ role: string; content: unknown }>) {
    if (m.role === 'system') {
      parts.push('request.instructions')
      continue
    }
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content as Array<{ type: string; text?: string }>)
    for (const b of blocks) {
      if (b.type === 'image' || b.type === 'image_url') parts.push(`${task}.image`)
      else if (INSTRUCTIONS.includes(b.text!) || /^Page [1-6]:$/.test(b.text!)) parts.push('request.instructions')
      else {
        const found = /^<data>\n(.*)\n<\/data>\n<wish>\n(.*)\n<\/wish>$/.exec(b.text ?? '')
        if (found) parts.push(...leaves(JSON.parse(found[1]), task), `${task}.wish`)
        else if (task === 'document' && /^<data>\n[^<>]*\n<\/data>$/.test(b.text ?? '')) parts.push('document.text')
        else parts.push(`${task}.${b.type}`)
      }
    }
  }
  return parts
}

async function sentBy({ to, model, key, answer }: FakeService, plan: PlanPayload = PLAN, recipe: RecipePayload = RECIPE) {
  const { fetchImpl, sent } = fakeFetch(answer({}))
  const guard = createAiGuard({ fetchImpl, keys: { read: async () => key }, readGate: async () => openGate(to) })
  const writer = guard.writer(to, model)
  await writer.generateJson('plan', plan, live())
  await writer.generateJson('recipe', recipe, live())
  await writer.readPhoto!(PHOTO, live())
  await writer.readRecipe!([PHOTO, PHOTO], live())
  await guard.listModels(to, live())
  expect(sent).toHaveLength(5)
  return sent
}
const TASKS = ['plan', 'recipe', 'photo', 'recipe_photo', 'models']

describe.each(SERVICES)('the consent text for $name', (service) => {
  const { to, key, texts } = service
  const allText = wordsOf(to)

  it('names every part of every request, and nothing that is not sent', async () => {
    const sent = await sentBy({ ...service, key: key ?? 'a-key' })
    const parts = new Set(sent.flatMap((s, i) => partsOf(TASKS[i], s)))
    expect([...parts, ...ADDED_BY_THE_SYSTEM].sort()).toEqual([...new Set(linesOf(to).flatMap((l) => l.covers))].sort())
  })

  it('names the languages, the app and the system, which the device adds to every request', () => {
    expect(allText).toMatch(/every request: the languages it is set to, this app's name and version, and versions of its system/)
    expect(allText).toMatch(/OpenSlate sends only the key, (?:if you saved one, )?together with what your device adds to every request\./)
  })

  it('says rightly that showing the models and the test send only the key', async () => {
    const sent = (await sentBy(service))[4]
    expect(sent.init.method).toBe('GET')
    expect(partsOf('models', sent)).toEqual(key === null ? [] : ['request.key'])
  })

  it('says rightly that the instructions are the same for every family', async () => {
    const other = await sentBy(
      service,
      { recipes: [{ alias: 'r1', title: 'Curry', mainIngredient: 'lentils', tags: [], ingredientsOnHand: 0 }], fill: [{ weekday: 'friday', meal: 'lunch' }], wish: '' },
      { use: ['rice'], leaveOut: ['egg'], diets: ['vegan'], wish: '' }
    )
    const fixed = (all: Sent[]) =>
      all.slice(0, 4).map((s) => {
        const body = JSON.parse(s.init.body as string) as { messages: Array<{ role: string }> }
        return { ...body, messages: body.messages.filter((m) => m.role === 'system') }
      })
    expect(fixed(other)).toEqual(fixed(await sentBy(service)))
  })

  it('says that diets and foods to leave out can be about health, in bold', () => {
    expect(linesOf(to).filter((l) => l.strong).map((l) => l.covers)).toEqual([['recipe.diets', 'recipe.leaveOut']])
    expect(allText).toContain('allergies or health')
  })

  it('names both kinds of photos, that each is asked about, and what is not in the copy', () => {
    for (const words of ['a photo of your fridge or pantry', 'the photos of a recipe, such as a handwritten card', 'agree to it, every time', 'without the place, the time and the camera', 'everything that can be seen in it']) {
      expect(allText).toContain(words)
    }
  })

  it('names the way back and the names in titles', () => {
    for (const words of ['withdraw this consent at any time', 'If a name is in them', "OpenSlate's developer receives nothing"]) expect(allText).toContain(words)
  })

  it('shows as preview exactly the text of real requests', async () => {
    const [plan, , photo, card] = await sentBy(service)
    const prompt = promptFor('plan', PLAN, providerOf(to))
    expect(texts(plan.init.body!)).toEqual([prompt.system, prompt.user])
    const previews = examplePreviews(to)
    expect(previews.map((p) => p.heading)).toEqual(['To change your plan', 'To write a new recipe', 'To find the foods in a photo, sent with the photo', 'To copy a recipe from photos, sent with the photos'])
    expect(previews[0].text.startsWith(prompt.system)).toBe(true)
    expect(previews[0].text).toContain('"ingredientsOnHand":4')
    expect(previews[1].text).toContain('"leaveOut":["peanut"]')
    // The photo request has the photo and one text, and no other instructions.
    expect(texts(photo.init.body!)).toEqual([previews[2].text])
    expect(texts(card.init.body!)).toEqual(['Page 1:', 'Page 2:', previews[3].text])
  })
})

describe.each(SERVICES)('the consent text about documents for $name', (service) => {
  const { to, model, key, answer, texts } = service
  async function documents() {
    const { fetchImpl, sent } = fakeFetch(answer({}))
    const writer = createAiGuard({ fetchImpl, keys: { read: async () => key ?? 'a-key' }, readGate: async () => openGate(to) }).writer(to, model)
    await writer.generateJson('document', FLYER, live())
    await writer.readDocument!(PHOTO, live())
    expect(sent).toHaveLength(2)
    return sent
  }

  it('names every part of both requests, and nothing that is not sent', async () => {
    const [text, photo] = await documents()
    const parts = new Set([...partsOf('document', text), ...partsOf('document_photo', photo)])
    expect([...parts, ...ADDED_BY_THE_SYSTEM].sort()).toEqual([...new Set(linesOf(to, 'documents').flatMap((l) => l.covers))].sort())
  })

  it('says that the whole document is sent with what is in it, and that each one is asked about', () => {
    for (const words of ['the whole text', 'up to 20,000 characters', 'names, addresses, phone numbers', 'everything that can be seen in it', 'agree to it, every time', 'Of a PDF only the text is sent', 'withdraw this consent at any time']) {
      expect(wordsOf(to, 'documents')).toContain(words)
    }
  })

  it('says the same about every request as the text about recipes', () => {
    expect(consentText(to, 'documents').sections.at(-1)).toEqual(consentText(to).sections.at(-1))
  })

  it('shows as preview exactly the text of real requests', async () => {
    const [text, photo] = await documents()
    const previews = examplePreviews(to, 'documents')
    expect(previews).toHaveLength(2)
    expect(texts(text.init.body!).join('\n\n')).toBe(previews[0].text)
    expect(texts(photo.init.body!)).toEqual([previews[1].text])
  })
})

it('a field that is sent and not named would be found', () => {
  const sent = { url: 'https://example.org/v1/messages', init: { headers: { 'X-Household': 'x' }, body: JSON.stringify({ metadata: 1, messages: [{ role: 'user', content: '<data>\n{"recipes":[{"notes":"x"}]}\n</data>\n<wish>\nx\n</wish>' }] }) } } as unknown as Sent
  expect(partsOf('plan', sent)).toEqual(['header.X-Household', 'body.metadata', 'plan.recipes.notes', 'plan.wish'])
})

describe('who gets it', () => {
  it('a company is named with its bill and what it says about keeping data', () => {
    for (const words of ['Send recipe data to Anthropic?', 'Anthropic bills your account', 'within 30 days']) expect(wordsOf('anthropic')).toContain(words)
    for (const words of ['Send recipe data to OpenAI?', 'the company that runs ChatGPT', 'OpenAI bills your account', 'up to 30 days']) expect(wordsOf('openai')).toContain(words)
    expect(wordsOf('openai')).not.toMatch(/Anthropic|Claude/)
  })

  it('an own address is named by its host and port, and nothing is promised for it', () => {
    for (const [to, host] of [[OWN, 'ai.example.org'], [HOME, '192.168.1.20:11434']] as const) {
      const words = wordsOf(to)
      expect(consentText(to).title).toBe(`Send recipe data to ${host}?`)
      expect(consentText(to).intro).toContain(`straight to ${host}, the address you entered.`)
      expect(words).toContain(`Whoever runs ${host} may keep it, use it or pass it on, depending on their terms.`)
      expect(words).not.toMatch(/Anthropic|Claude|OpenAI|ChatGPT|30 days|bills your account/)
    }
  })

  it('a connection without encryption is named, and only there', () => {
    expect(wordsOf(HOME)).toContain('The connection to this address is not encrypted')
    expect([wordsOf(OWN), wordsOf('openai'), wordsOf('anthropic')].join()).not.toContain('not encrypted')
  })

  it('everything about what is sent is the same as for Anthropic', () => {
    const whatIsSent = (to: Receiver) => consentText(to).sections.slice(0, 3)
    for (const { to } of SERVICES) expect(whatIsSent(to)).toEqual(whatIsSent('anthropic'))
  })
})

/**
 * Whoever agreed to a text agreed to that text. When this fails, the text or the parts of a request changed: raise
 * CONSENT_VERSION in guard.ts, so that everybody is asked again, and add a line here. Only a version that no
 * released app has shown may be changed in place.
 */
const SHOWN: Record<number, Record<string, string>> = {
  1: { anthropic: '46792401332d89f3', openai: '3ed52f13829a4341', own: '1eaff906448c36a4', home: 'd4791a7c0e0b8881' },
  2: { anthropic: 'b0c09e5db8992967', openai: '873b049b99bfb91e', own: 'ce9ba5e38686d02a', home: 'b05dcfb0ec514ed8' },
}
it('a changed text has a new CONSENT_VERSION', () => {
  const hash = (to: Receiver) => createHash('sha256').update(JSON.stringify(consentText(to))).digest('hex').slice(0, 16)
  expect({ anthropic: hash('anthropic'), openai: hash('openai'), own: hash(OWN), home: hash(HOME) }).toEqual(SHOWN[CONSENT_VERSION])
  expect(Math.max(...Object.keys(SHOWN).map(Number))).toBe(CONSENT_VERSION)
})

/** The same for the text about documents, with DOCUMENT_CONSENT_VERSION. It is agreed to on its own. */
const SHOWN_DOCUMENTS: Record<number, Record<string, string>> = {
  1: { anthropic: 'd5bd9bdc984b9feb', openai: '10151c5b482b7cf4', own: '4f91cab62ef46f19', home: 'd9f9c15f0d7c5a2b' },
}
it('a changed text about documents has a new DOCUMENT_CONSENT_VERSION', () => {
  const hash = (to: Receiver) => createHash('sha256').update(JSON.stringify(consentText(to, 'documents'))).digest('hex').slice(0, 16)
  expect({ anthropic: hash('anthropic'), openai: hash('openai'), own: hash(OWN), home: hash(HOME) }).toEqual(SHOWN_DOCUMENTS[DOCUMENT_CONSENT_VERSION])
  expect(Math.max(...Object.keys(SHOWN_DOCUMENTS).map(Number))).toBe(DOCUMENT_CONSENT_VERSION)
})
