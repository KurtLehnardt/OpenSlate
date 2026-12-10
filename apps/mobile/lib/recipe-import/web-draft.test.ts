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
  it('fills the form and appends the source to the description', () => {
    const d = draft(PAGE)
    expect(d.title).toBe('Vegan Chili')
    expect(d.description).toBe(
      'Smoky & hearty.\nServings: 6 servings · Prep: 15 min · Cook: 1 hr\nSource: https://chili.example.com/vegan-chili',
    )
    expect(d.ingredients).toBe('2 cans beans\n1 onion, diced\n1 tbsp chili powder')
    expect(d.instructions).toBe('Saute the onion.\nAdd beans and simmer.')
    expect(d.empty).toBe(false)
    expect(d.truncated).toBe(false)
    expect(d.tags).toContain('Dinner')
    expect(d.tags).toContain('Vegan')
  })

  it('keeps only the source line when the page has no other description', () => {
    const d = draft(`<script type="application/ld+json">{"@type":"Recipe","name":"Toast","recipeIngredient":["1 slice bread"],"recipeInstructions":["Toast it."]}</script>`, 'https://a.example.com/toast')
    expect(d.description).toBe('Source: https://a.example.com/toast')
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
