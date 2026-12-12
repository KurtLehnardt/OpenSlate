import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractRecipeFromHtml } from '@skylite/shared'
import { checkRecipeLinkForFetch, PINTEREST_GUIDANCE_WEB, recipeLinkOutcome } from '@/lib/recipe-link-guard'

const FIXTURES = join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'src', '__tests__', 'fixtures', 'web')
const load = (name: string) => readFileSync(join(FIXTURES, name), 'utf8')

describe('checkRecipeLinkForFetch: Pinterest is refused before any fetch', () => {
  it.each([
    'https://www.pinterest.com/pin/123/',
    'https://pinterest.com/pin/123',
    'http://www.pinterest.com/pin/123',
    'https://www.pinterest.co.uk/pin/123/',
    'https://www.pinterest.ca/pin/1',
    'https://www.pinterest.com.au/pin/1',
    'https://www.pinterest.de/pin/1',
    'https://www.pinterest.fr/pin/1',
    'https://es.pinterest.com/pin/1',
    'https://pin.it/4abCdEf',
    'http://pin.it/4abCdEf',
    'https://api.pinterest.com/url_shortener/abc/redirect/',
    'https://www.pinterest.com:8443/pin/1',
    'https://www.pinterest.com./pin/1',
    'https://WWW.PINTEREST.COM/pin/1',
    'https://ｐｉｎ.it/abc',
    'https://www。pinterest。com/pin/1',
    'Check this out https://pin.it/4abCdEf',
  ])('%s', (url) => {
    const r = checkRecipeLinkForFetch(url)
    expect(r).toEqual({ ok: false, reason: 'pinterest', message: PINTEREST_GUIDANCE_WEB.message })
  })

  it('the guidance names the original recipe site and offers a photo import', () => {
    expect(PINTEREST_GUIDANCE_WEB.message).toMatch(/click through to the original recipe website/)
    expect(PINTEREST_GUIDANCE_WEB.alternative).toBe('photo')
  })

  it('accepts an ordinary recipe link and keeps the existing private address rules', () => {
    expect(checkRecipeLinkForFetch('https://example.com/banana-bread/')).toEqual({ ok: true, url: 'https://example.com/banana-bread/' })
    expect(checkRecipeLinkForFetch('https://notpinterest.com/a')).toMatchObject({ ok: true })
    expect(checkRecipeLinkForFetch('http://example.com/a')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(checkRecipeLinkForFetch('https://localhost/a')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(checkRecipeLinkForFetch('https://192.168.1.5/a')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(checkRecipeLinkForFetch('not a url')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(checkRecipeLinkForFetch('')).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('uses the same check for a redirect target', () => {
    // The route calls checkRecipeLinkForFetch on every Location it is sent to.
    expect(checkRecipeLinkForFetch('https://pin.it/abc')).toMatchObject({ ok: false, reason: 'pinterest' })
  })
})

describe('recipeLinkOutcome: a front page is not a recipe', () => {
  const MESSAGE = "This looks like the site's home page, not a recipe. Paste the link to the recipe page itself."

  it('flags a blog front page with no Recipe data and names the host', () => {
    const url = 'https://example-kitchen.test/'
    const out = recipeLinkOutcome(url, extractRecipeFromHtml(load('blog-homepage.html'), url))
    expect(out).toEqual({ error: 'home_page', message: MESSAGE, destination: 'example-kitchen.test' })
  })

  it('does not flag the same markup at a recipe path, or a front page with a Recipe', () => {
    const deep = 'https://example-kitchen.test/recipes/'
    expect(recipeLinkOutcome(deep, extractRecipeFromHtml(load('blog-homepage.html'), deep))).toBeNull()
    const root = 'https://example-kitchen.test/'
    expect(recipeLinkOutcome(root, extractRecipeFromHtml(load('wprm.html'), root))).toBeNull()
  })
})
