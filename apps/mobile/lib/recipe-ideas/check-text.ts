/**
 * The words around a generated recipe (docs/specs/recipe-ideas.md 5.5, 8.1 and 8.2). Pure. No sentence
 * here promises anything about an allergy: the check is a filter that can miss something.
 */
import type { RecipeProblem, RemovedAdvice, ReviewItem } from '@skylite/shared'

export const AI_MARK = 'Written by AI'
export const REVIEW_TITLE = 'Written by AI. Read it before you cook.'
export const REVIEW_TEXT =
  'OpenSlate checked the ingredients against the family’s food settings. It cannot see hidden ingredients in a sauce or a spice mix, so check labels.'
export const CHECK_THESE = 'Check these ingredients'
export const CONFIRM_LABEL = 'I checked these ingredients'
export const COOK_THROUGH = 'Cook meat, poultry, fish and eggs all the way through. Use a food thermometer.'
export const NOT_CHECKED = 'This recipe could not be checked.'

/** One line of "Check these ingredients". */
export function reviewLine(item: ReviewItem): string {
  switch (item.kind) {
    case 'label':
      return `"${item.name}": read the label.`
    case 'unknown':
      return `"${item.name}": OpenSlate does not know this ingredient.`
    case 'unlisted':
      return `"${item.name}": a step uses it, but it is not in the ingredient list.`
    case 'words':
      return `OpenSlate does not know ${item.words.length === 1 ? 'this word' : 'these words'} in the text: ${item.words.map((w) => `"${w}"`).join(', ')}.`
  }
}

export function removedText(removed: readonly RemovedAdvice[]): string[] {
  const out: string[] = []
  if (removed.includes('storage')) out.push('OpenSlate removed a storage tip.')
  if (removed.includes('safety')) out.push('OpenSlate removed advice about food safety or allergies.')
  return out
}

export const unconfirmedText = (tag: string): string => `OpenSlate cannot confirm that this is ${tag}. Add the tag yourself if it is.`

const lower = (name: string): string => name.trim().toLowerCase()

/** Why a recipe was thrown away before anybody saw it. */
export function thrownAwayText(problem: RecipeProblem): string {
  const end = 'OpenSlate threw it away.'
  switch (problem.code) {
    case 'left_out':
      return `The recipe contained ${lower(problem.what)}, which your family leaves out. ${end}`
    case 'diet':
      return `The recipe was not ${lower(problem.what)}. ${end}`
    case 'not_listed':
      return `A step used ${lower(problem.what)}, which was not in the ingredient list. ${end}`
    case 'form':
    case 'unreadable':
    case 'claim':
    case 'failed':
      return `${NOT_CHECKED} ${end}`
  }
}

/** Why the form cannot save the recipe as it is now, and what to change. */
export function cannotSaveText(problem: RecipeProblem): string {
  switch (problem.code) {
    case 'left_out':
      return `This recipe contains ${lower(problem.what)}, which your family leaves out: "${problem.text}"`
    case 'diet':
      return `This recipe is not ${lower(problem.what)}: "${problem.text}"`
    case 'not_listed':
      return `A step uses ${lower(problem.what)}, which is not in the ingredient list: "${problem.text}"`
    case 'unreadable':
      return `OpenSlate cannot read this line, so it cannot check it: "${problem.text}"`
    case 'form':
      return FORM_TEXT[problem.what]
    case 'claim':
    case 'failed':
      return NOT_CHECKED
  }
}

const FORM_TEXT: Record<Extract<RecipeProblem, { code: 'form' }>['what'], string> = {
  fields: NOT_CHECKED,
  title: 'The recipe needs a title.',
  ingredients: 'The recipe needs at least two ingredients, one on each line.',
  steps: 'The recipe needs at least one step.',
  too_long: 'A line is too long to be checked. Split it into shorter ones.',
  too_many: 'The recipe has more than 40 ingredients or 40 steps, so it cannot be checked.',
  web_address: 'There is a web address in the text. Put it into "Source link" instead.',
}
