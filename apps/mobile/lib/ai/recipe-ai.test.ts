import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { anthropicJson } = await import('./anthropic')
const { startDeadline } = await import('./deadline')
const { recipePreview, recipeRequest, rulesForProvider } = await import('./recipe-ai')
const { DUMMY_KEY, RECIPE_ANSWER, fakeFetch, message } = await import('./testing/fakes')

const rules = { excludeIngredients: ['peanut'], dietaryRestrictions: ['vegetarian'] }
const data = { chosen: ['eggs', 'spinach'], missing: ['milk'], rules, wish: 'in one pan' }

describe('the request for a new recipe', () => {
  it('has the chosen foods, the family rules, what is not there as a food to leave out, and the wish', () => {
    expect(recipeRequest(data)).toEqual({ use: ['eggs', 'spinach'], leaveOut: ['peanut', 'milk'], diets: ['vegetarian'], wish: 'in one pan' })
  })

  it('takes nothing else along', () => {
    const more = { ...data, household: 'MARKER', rules: { ...rules, members: ['MARKER'] } }
    expect(JSON.stringify(recipeRequest(more))).not.toContain('MARKER')
  })

  it('never has a tag to skip, which can hold a name; a food that is also such a tag stays', () => {
    const payload = recipeRequest({ ...data, rules: { ...rules, excludeTags: ['bo-hates-it', 'peanut'] } })
    expect(payload.leaveOut).toEqual(['peanut', 'milk'])
    expect(recipePreview(payload, 'anthropic')!.text).not.toContain('bo-hates-it')
    expect(rulesForProvider({ excludeTags: ['bo-hates-it'] })).toEqual({ leaveOut: [], diets: [] })
  })

  it('does not ask for a chosen food that the family leaves out', () => {
    expect(recipeRequest({ ...data, chosen: ['eggs', 'peanuts', 'chicken'] }).use).toEqual(['eggs'])
    expect(recipePreview(recipeRequest({ ...data, chosen: ['peanut butter'] }), 'anthropic')).toBeNull()
  })

  it('is shown word for word as it is sent', async () => {
    const payload = recipeRequest(data)
    const { fetchImpl, sent } = fakeFetch(message(RECIPE_ANSWER))
    const deadline = startDeadline(new AbortController().signal)
    await anthropicJson({ fetchImpl, key: DUMMY_KEY, deadline }, 'claude-opus-5-6', 'recipe', payload)
    deadline.end()
    const body = JSON.parse(sent[0].init.body!) as { system: string; messages: Array<{ content: string }> }
    expect(recipePreview(payload, 'anthropic')).toEqual({ heading: 'To write a new recipe', text: `${body.system}\n\n${body.messages[0].content}` })
  })

  it.each([
    ['a food to leave out', { rules: { ...rules, excludeIngredients: ['www.example.org'] } }],
    ['a diet', { rules: { ...rules, dietaryRestrictions: ['x'.repeat(101)] } }],
    ['a food that is not there', { missing: ['www.example.org'] }],
    ['every chosen food', { chosen: ['www.example.org'] }],
  ])('has no preview when %s cannot be sent, so nothing goes out without it', (_, over) => {
    expect(recipePreview(recipeRequest({ ...data, ...over }), 'anthropic')).toBeNull()
  })
})
