import { afterEach, describe, expect, it, vi } from 'vitest'
import { batchAsOne, batchDraft, closeBatch, getBatch, leaveQuestion, markSaved, nextInQueue, openBatch, queuePlace, receiveText, sameAsDraft, setQueue, subscribeBatch } from './batch'
import { draftFromText } from './review'

const recipe = (title: string) => `# ${title}\n## Ingredients\n2 cups flour\n1 egg\n## Method\n1. Mix it all and bake for 20 minutes.\n`
const THREE = ['Pancakes', 'Waffles', 'Crepes'].map(recipe).join('\n')
const ids = () => getBatch()!.items.map((i) => i.id)

afterEach(closeBatch)

describe('batch of recipes', () => {
  it('opens for several recipes only', () => {
    expect(openBatch(recipe('Pancakes'))).toBe(false)
    expect(getBatch()).toBeNull()
    expect(openBatch(THREE)).toBe(true)
    expect(getBatch()!.items.map((i) => [i.title, i.savedId])).toEqual([['Pancakes', null], ['Waffles', null], ['Crepes', null]])
    expect(getBatch()!.text).toBe(THREE)
  })

  it('gives the draft of one recipe with its own title and lines', () => {
    openBatch(THREE)
    const draft = batchDraft(ids()[1])!
    expect([draft.title, draft.ingredients, draft.instructions]).toEqual(['Waffles', '2 cups flour\n1 egg', 'Mix it all and bake for 20 minutes.'])
    expect(batchDraft('x')).toBeNull()
    expect(batchDraft(undefined)).toBeNull()
  })

  it('goes through the chosen recipes and skips saved ones', () => {
    openBatch(THREE)
    const [a, b, c] = ids()
    setQueue([a, b, c])
    expect(queuePlace(b)).toEqual({ place: 2, of: 3 })
    expect(nextInQueue(a)).toBe(b)
    markSaved(b, 'r1')
    expect(nextInQueue(a)).toBe(c)
    expect(nextInQueue(c)).toBeNull()
    setQueue([b])
    expect(queuePlace(b)).toBeNull()
    expect(nextInQueue(b)).toBeNull()
    expect(nextInQueue(a)).toBeNull()
  })

  it('never uses an id twice, so an old form cannot mark a recipe of a new list', () => {
    openBatch(THREE)
    const old = ids()[0]
    openBatch(THREE)
    expect(ids()).not.toContain(old)
    markSaved(old, 'r1')
    expect(getBatch()!.items.every((i) => i.savedId === null)).toBe(true)
    closeBatch()
    markSaved(old, 'r1')
    setQueue([old])
    expect(getBatch()).toBeNull()
  })

  it('tells its listeners', () => {
    const seen = vi.fn()
    const stop = subscribeBatch(seen)
    openBatch(THREE)
    markSaved(ids()[0], 'r1')
    stop()
    closeBatch()
    expect(seen).toHaveBeenCalledTimes(2)
  })
})

describe('receiveText', () => {
  it('reads a guess as one recipe with the whole text and offers the list', () => {
    const draft = receiveText(THREE)!
    expect(getBatch()).toBeNull()
    expect(draft).toEqual({ ...draftFromText(THREE), several: { text: THREE, count: 3 } })
  })

  it('opens the list only when the text labels its recipes', () => {
    const labelled = ['Pancakes', 'Waffles'].map((t, i) => `Recipe ${i + 1}: ${t}\nIngredients\n2 cups flour\n1 egg\nMethod\nMix it all.\n`).join('\n')
    expect(receiveText(labelled)).toBeNull()
    expect(getBatch()!.certain).toBe(true)
  })

  it('gives one recipe exactly as before', () => {
    expect(receiveText(recipe('Pancakes'))).toEqual(draftFromText(recipe('Pancakes')))
    expect(receiveText('')!.empty).toBe(true)
  })
})

describe('batchAsOne', () => {
  it('gives the whole text, and offers the list only while nothing is saved', () => {
    expect(batchAsOne()).toBeNull()
    openBatch(THREE)
    expect(batchAsOne()!.several).toEqual({ text: THREE, count: 3 })
    markSaved(ids()[0], 'r1')
    expect(batchAsOne()).toEqual(draftFromText(THREE))
  })
})

describe('sameAsDraft', () => {
  const draft = { ...draftFromText('Soup\n\nIngredients\n1 cup water\n\nMethod\n1. Boil it.'), tags: ['Dinner', 'Lunch'] }
  const form = { title: draft.title, description: draft.description, sourceUrl: '', ingredients: draft.ingredients, instructions: draft.instructions, tags: ['Lunch', 'Dinner'] }

  it('sees any change of the form', () => {
    expect(sameAsDraft(draft, form)).toBe(true)
    for (const key of ['title', 'description', 'sourceUrl', 'ingredients', 'instructions'] as const)
      expect([key, sameAsDraft(draft, { ...form, [key]: `${form[key]}x` })]).toEqual([key, false])
    expect(sameAsDraft(draft, { ...form, tags: ['Lunch'] })).toBe(false)
  })
})

describe('leaveQuestion', () => {
  it('names what is lost and what stays', () => {
    openBatch(THREE)
    const items = () => getBatch()!.items
    expect(leaveQuestion(items(), items())).toEqual({
      title: 'Leave 3 recipes out?',
      message: '"Pancakes", "Waffles" and 1 more are not saved. To get them later, import the text again.',
    })
    markSaved(ids()[0], 'r1')
    expect(leaveQuestion(items(), items().slice(1)).message).toBe(
      '"Waffles" and "Crepes" are not saved. To get them later, import the text again. The recipe that you saved stays.'
    )
    markSaved(ids()[1], 'r2')
    expect(leaveQuestion(items(), items().slice(2))).toEqual({
      title: 'Leave 1 recipe out?',
      message: '"Crepes" is not saved. To get it later, import the text again. The 2 recipes that you saved stay.',
    })
  })
})
