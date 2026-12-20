import { describe, expect, it } from 'vitest'
import { extractRecipeFromHtml, isWebExtractError } from '@skylite/shared'
import { draftFromWeb, formatMinutes } from './web-draft'

const PAGE = `<script type="application/ld+json">{"@type":"Recipe","name":"Vegan Chili","description":"Smoky &amp; hearty.","image":"/c.jpg","recipeYield":"6","prepTime":"PT15M","cookTime":"PT1H","recipeCategory":"Dinner","keywords":"vegan, chili","recipeIngredient":["2 cans beans","1 onion, diced","1 tbsp chili powder"],"recipeInstructions":["Saute the onion.","Add beans and simmer."]}</script>`

function draft(html: string, url = 'https://chili.example.com/vegan-chili') {
  const r = extractRecipeFromHtml(html, url)
  if (isWebExtractError(r)) throw new Error(r.error)
  return draftFromWeb(r)
}

describe('draftFromWeb', () => {
  it('fills the form and puts the page address in sourceUrl, not the description', () => {
    const d = draft(PAGE)
    expect(d.title).toBe('Vegan Chili')
    expect(d.description).toBe('Smoky & hearty.\nServings: 6 servings · Prep: 15 min · Cook: 1 hr')
    expect(d.description).not.toContain('Source:')
    expect(d.sourceUrl).toBe('https://chili.example.com/vegan-chili')
    expect(d.ingredients).toBe('2 cans beans\n1 onion, diced\n1 tbsp chili powder')
    expect(d.instructions).toBe('Saute the onion.\nAdd beans and simmer.')
    expect(d.empty).toBe(false)
    expect(d.truncated).toBe(false)
    expect(d.tags).toContain('Dinner')
    expect(d.tags).toContain('Vegan')
  })

  it('leaves the description empty when the page has none, with the address in sourceUrl', () => {
    const d = draft(`<script type="application/ld+json">{"@type":"Recipe","name":"Toast","recipeIngredient":["1 slice bread"],"recipeInstructions":["Toast it."]}</script>`, 'https://a.example.com/toast')
    expect(d.description).toBe('')
    expect(d.sourceUrl).toBe('https://a.example.com/toast')
  })

  it('keeps an address the source link rule refuses on the old description line, so it is never lost', () => {
    const r = extractRecipeFromHtml(PAGE, 'https://chili.example.com/r')
    if (isWebExtractError(r)) throw new Error(r.error)
    const long = `https://chili.example.com/${'a'.repeat(2100)}`
    const d = draftFromWeb({ ...r, sourceUrl: long })
    expect(d.sourceUrl).toBeUndefined()
    expect(d.description.split('\n').at(-1)).toBe(`Source: ${long}`)
    const none = draftFromWeb({ ...r, sourceUrl: '' })
    expect(none.sourceUrl).toBeUndefined()
    expect(none.description).not.toContain('Source:')
  })

  it('carries the reader notices, and no diet tag when the page was cut', () => {
    const items = Array.from({ length: 350 }, () => '"1 cup rice"').join(',')
    const d = draft(`<script type="application/ld+json">{"@type":"Recipe","name":"Vegan Rice","keywords":"vegan","recipeIngredient":[${items}],"recipeInstructions":["Cook."]}</script>`)
    expect(d.truncated).toBe(true)
    expect(d.tags).not.toContain('Vegan')
    expect(d.notices?.join(' ')).toMatch(/300 ingredients/)
  })

  it('flags ingredient lines that do not split', () => {
    const d = draft(`<script type="application/ld+json">{"@type":"Recipe","name":"X","recipeIngredient":["2 cups flour","2 tbsp"],"recipeInstructions":["Mix."]}</script>`)
    expect(d.unparsedLines).toEqual(['2 tbsp'])
  })

  it('formats minutes', () => {
    expect([formatMinutes(5), formatMinutes(60), formatMinutes(75), formatMinutes(485)]).toEqual(['5 min', '1 hr', '1 hr 15 min', '8 hr 5 min'])
  })
})
