import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAX_DOCUMENT_CHARS, MAX_PHOTO_SIDE, MAX_RECIPE_PHOTOS } from './payload'

vi.mock('expo-secure-store', () => ({}))
const { AI_SECURE_KEYS } = await import('../db/kv')

const repo = join(import.meta.dirname, '../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

/** Whether a text names the address of each company, compared as a whole host name, and an address of one's own. */
const namesProvider = (text: string) => {
  const names: string[] = text.match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) ?? []
  return ['api.anthropic.com', 'api.openai.com'].every((host) => names.includes(host)) && /address (?:of their own|that a parent entered)/.test(text)
}

/** What the documents say about the AI provider. */
interface Documents {
  policy: string
  dataSafety: string
  appPrivacy: string
}

const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + 1)
  return start < 0 || end < 0 ? '' : text.slice(start, end)
}

/** What is missing in the documents of an app that can send something to an AI provider. */
export function aiDocumentProblems({ policy, dataSafety, appPrivacy }: Documents): string[] {
  const network = between(policy, '### What the app sends over the network', '### Backups')
  const keychain = between(policy, '### Security PIN, Face ID and the Keychain', '### Notifications')
  const children = between(policy, '### Children', '### What the developer receives')
  const planned = between(policy, '### Features that are planned', '## Part 2')
  const notDeclared = /Not in this version, so not declared here:[^\n]*\bAI provider\b/.test(dataSafety)
  const facts: Array<[string, boolean]> = [
    ['PRIVACY.md names the provider address in the network list', namesProvider(network)],
    ['PRIVACY.md names the Keychain item of the key', AI_SECURE_KEYS.every((k) => keychain.includes(k))],
    ['PRIVACY.md speaks of the AI provider in the part about children', /\bAI provider\b|Anthropic/.test(children)],
    ['the checklist item for the AI provider is done', /^- \[x\] AI provider/m.test(policy)],
    ['data-safety.md names the provider address', namesProvider(dataSafety)],
    ['app-privacy.md names the providers', /Anthropic[^#]*OpenAI[^#]*an address that\s+the user enters/.test(appPrivacy)],
    ['PRIVACY.md no longer calls the AI provider planned', !/^- An AI provider/m.test(planned)],
    ['data-safety.md no longer says it is not in this version', !notDeclared],
  ]
  return facts.filter(([, done]) => !done).map(([fact]) => `missing: ${fact}`)
}

describe('the privacy documents and the AI provider', () => {
  const documents: Documents = {
    policy: read('PRIVACY.md'),
    dataSafety: read('apps/mobile/store/data-safety.md'),
    appPrivacy: read('apps/mobile/store/app-privacy.md'),
  }

  it('say that this version can send something', () => {
    expect(aiDocumentProblems(documents)).toEqual([])
  })

  it('would be wrong in every point with the texts from before', () => {
    const before: Documents = { policy: '### Features that are planned\n- An AI provider\n## Part 2', dataSafety: 'Not in this version, so not declared here: an AI provider', appPrivacy: '' }
    expect(aiDocumentProblems(before)).toHaveLength(8)
  })

  // The store build has no AI (lib/ai/build.ts), so the texts for the store do not speak of it. When the setting in
  // eas.json goes, this fails until they do (SUBMIT.md, "When AI is switched on").
  it('keep AI out of the review notes and the description exactly while the store build has none', () => {
    const off = /"EXPO_PUBLIC_OPENSLATE_AI": "off"/.test(read('apps/mobile/eas.json'))
    const notes = read('apps/mobile/store/review-notes.md').split('```')[1]
    const listing = read('apps/mobile/store/app-store-listing.md')
    const description = listing.slice(listing.indexOf('### Description')).split('```')[1]
    expect(/\bAI\b|Anthropic/.test(notes)).toBe(!off)
    if (off) expect(description).not.toMatch(/\bAI\b|Anthropic/)
    expect(/\*\*Not in the App Store version:\*\*/.test(documents.policy)).toBe(off)
    expect(/not in the store build/.test(documents.dataSafety)).toBe(off)
    expect(/^## AI is not in this version$/m.test(documents.appPrivacy)).toBe(off)
  })

  // The documents name each request. The next screen that asks the guard for a writer must fail here, so that its pull
  // request changes them.
  it('name the four uses of a writer, a meal plan, a new recipe, the text of a document and photos, and say that there is no other', () => {
    const mobile = join(repo, 'apps/mobile')
    const users = ['app', 'components', 'hooks', 'lib', 'contexts']
      .flatMap((dir) => readdirSync(join(mobile, dir), { recursive: true }).map((f) => join(dir, String(f))))
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith('lib/ai/'))
      .filter((f) => /\baiGuard\s*\??\.\s*writer\b/.test(readFileSync(join(mobile, f), 'utf8')))
    expect(users).toEqual(['hooks/useAiPlan.ts', 'hooks/useNewRecipe.ts', 'hooks/useSendDocument.ts', 'hooks/useSendPhotos.ts'])
    expect(documents.policy).toContain('These seven are the only requests that this version sends to an AI provider.')
    // What the consent text says about a plan (lib/ai/consent.ts).
    for (const text of [documents.policy, documents.dataSafety]) {
      expect(text).toMatch(/titles, main ingredients and general tags of up to 60/)
      expect(text).toMatch(/[Aa]llergy and diet settings[^.]* are not sent/)
    }
    // And about a new recipe: the diets and foods to leave out go out, and that they can speak of health.
    for (const text of [between(documents.policy, '**To write a new recipe:**', '**To find the foods in a photo:**'), between(documents.dataSafety, '"Write a recipe" on "What can I make?"', '"Photo" on')]) {
      for (const part of [/the ingredients (?:you chose|that were chosen)/, /family's diets and (?:the )?foods to leave out/, /can say something about allergies or health/, /don't have, as foods to leave out/, /the wish/]) {
        expect(text).toMatch(part)
      }
    }
    // And about a photo of the fridge: it is shown first, each time, and it is smaller and without its metadata.
    for (const text of [between(documents.policy, '**To find the foods in a photo:**', '**To read a photographed recipe:**'), between(documents.dataSafety, '"Photo" on "What can I make?"', '"Read with"')]) {
      for (const part of [/one (?:request for each photo|photo of the fridge or pantry in each request)/, new RegExp(`at most ${MAX_PHOTO_SIDE} pixels`), /the place, the time and the camera/, /Only when a parent taps Send photo|only after a parent has seen this copy and tapped Send photo, every time/]) {
        expect(text).toMatch(part)
      }
    }
    expect(documents.appPrivacy).toMatch(/Finding the foods in a photo on "What can I make\?"\*\* \(#187\) sends a photo/)
    // And about the photos of a recipe: all pages in one request, shown first, each time.
    for (const text of [between(documents.policy, '**To read a photographed recipe:**', '**To find events, chores and list items in a document:**'), between(documents.dataSafety, '"Read with" and the name', '"Read the text with"')]) {
      for (const part of [/at most six\) in one request/, /smaller cop(?:y|ies)/, /Only when a parent taps Send photo|only after a parent has seen them and tapped Send photo/, /every time/]) {
        expect(text).toMatch(part)
      }
    }
    // And about a document (#183): the whole text goes, with what is in it, or one photo, and each is shown first.
    for (const text of [between(documents.policy, '**To find events, chores and list items in a document:**', 'These seven are'), between(documents.dataSafety, '"Read the text with"', 'iOS adds')]) {
      for (const part of [/whole text/, /20,000 characters/, /names, addresses, phone numbers and notes about health/, /taps Send text|tapped Send text, every time/, /(?:never the file|The PDF file itself is not sent)/, /one photo of a document/]) {
        expect(text).toMatch(part)
      }
    }
    expect(MAX_DOCUMENT_CHARS).toBe(20_000)
    expect(documents.appPrivacy).toMatch(/Reading a document in Import events\*\* \(#183\) sends the whole text/)
    expect(MAX_RECIPE_PHOTOS).toBe(6)
    expect(documents.appPrivacy).toMatch(/Reading a photographed recipe in the photo import\*\* \(#187\) sends the photos/)
    expect(between(documents.policy, '## Part 1: the iPhone and iPad app\n', '### What the app stores')).toMatch(/new recipe, which sends[^.]*diets and foods to leave out/)
    expect(documents.appPrivacy).toMatch(/A new recipe on "What can I make\?"\*\* \(#187\) sends[^.]*diets and foods to leave out/)
    expect(read('docs/privacy-policy.md')).toBe(documents.policy)
    // An own address works without a key, so removing the key does not stop it.
    expect(between(documents.policy, '**Taking it back:**', '**What Anthropic keeps')).toContain('An address of your own can work without a key, so withdraw the consent or remove the address to stop it.')
    // The permission for a computer at home is in the policy, and the texts say that the store build does not have it.
    expect(read('apps/mobile/app.config.ts')).toContain('NSLocalNetworkUsageDescription')
    expect(documents.policy).toMatch(/\| Local network \|[^|]*Not in the App Store version \|/)
    expect(documents.dataSafety).toMatch(/NSLocalNetworkUsageDescription[^.]*the store build has neither\./)
    // The owner's decision before a version with AI is submitted stays in sight, and nothing says that only a key is sent.
    expect(documents.appPrivacy).toContain('Before a version with AI is submitted, the owner decides')
    expect(Object.values(documents).join()).not.toMatch(/only tests a key|only request is Test key|No screen sends anything else yet/)
  })
})
