/**
 * Pure mapping from the shared text parser's result to the state of the normal
 * recipe form (app/recipe/new.tsx). No React Native imports.
 *
 * The form keeps ingredients as one editable line each, so the raw lines go in
 * unchanged. Lines the ingredient parser could not split are listed so the user
 * can check them. The form has no servings or time fields, so those go into the
 * description line. Pasted text has no source link; the web-link importer
 * fills `sourceUrl` (recipes.source_url, schema v6).
 */
import { parseRecipeText, suggestTags, type ParsedRecipeText, type RecipeCheck, type RemovedAdvice } from '@skylite/shared'

export interface ImportDraft {
  title: string
  description: string
  /** One ingredient per line, as written. */
  ingredients: string
  /** One step per line. */
  instructions: string
  /** Suggested tags, pre-selected on the form. */
  tags: string[]
  /** Ingredient lines the parser could not split into an item; shown for review. */
  unparsedLines: string[]
  /** The parser stopped early (very long text). */
  truncated: boolean
  /** True when no title, ingredient or step was found. */
  empty: boolean
  /** Extra sentences for the review screen (a web import says how it read the page). */
  notices?: string[]
  /** The page the recipe came from (an http(s) link), saved to recipes.source_url. */
  sourceUrl?: string
  /** The text looks like several recipes, but that is a guess: the form holds all of it and offers the list. */
  several?: { text: string; count: number }
  /**
   * An AI wrote this recipe, and `checkGeneratedRecipe` let it through. The form then shows the review for it,
   * checks every change again, and saves it with the source 'ai_generated'. Only `draftFromGenerated` sets it.
   */
  generated?: GeneratedDraft
}

export interface GeneratedDraft {
  /** The kinds of advice that were taken out of the model's text. */
  removed: readonly RemovedAdvice[]
  /** What somebody said they don't have when they asked for the recipe. The form says when the recipe uses it all the same. */
  missing: readonly string[]
}

/** Short notice shown on the review screen when the parser cut the text. */
export const TRUNCATED_NOTICE =
  'This text was very long, so only part of it was read. Check the recipe for missing parts. Diet tags were not suggested.'

function describe(parsed: ParsedRecipeText): string {
  const parts: string[] = []
  if (parsed.servings) parts.push(`Servings: ${parsed.servings}`)
  if (parsed.prepTime) parts.push(`Prep: ${parsed.prepTime}`)
  if (parsed.cookTime) parts.push(`Cook: ${parsed.cookTime}`)
  if (parsed.totalTime) parts.push(`Total: ${parsed.totalTime}`)
  return parts.join(' · ')
}

/** Maps a parse result to form state. Tags come from suggestTags (it honours `truncated`). */
export function draftFromParsed(parsed: ParsedRecipeText): ImportDraft {
  const unparsedLines = parsed.parsedIngredients
    .filter((p) => p.item.trim() === '')
    .map((p) => p.raw.trim())
    .filter(Boolean)
  const tags = suggestTags({
    title: parsed.title,
    ingredients: parsed.ingredients,
    steps: parsed.steps,
    prepTime: parsed.prepTime,
    cookTime: parsed.cookTime,
    totalTime: parsed.totalTime,
    truncated: parsed.truncated,
  })
  return {
    title: parsed.title,
    description: describe(parsed),
    ingredients: parsed.ingredients.join('\n'),
    instructions: parsed.steps.join('\n'),
    tags: [...tags],
    unparsedLines,
    truncated: parsed.truncated,
    empty: !parsed.title && parsed.ingredients.length === 0 && parsed.steps.length === 0,
  }
}

/**
 * A recipe that an AI wrote and the check let through -> form state. It takes the result of the check and not
 * a recipe, so nothing unchecked can come in here. No tag is added: a word list cannot prove a diet.
 */
export function draftFromGenerated(check: Extract<RecipeCheck, { ok: true }>, missing: readonly string[]): ImportDraft {
  const { title, description, ingredients, steps } = check.recipe
  return {
    title,
    description,
    ingredients: ingredients.join('\n'),
    instructions: steps.join('\n'),
    tags: [],
    unparsedLines: [],
    truncated: false,
    empty: false,
    generated: { removed: [...check.removed], missing: [...missing] },
  }
}

/** Pasted or file text -> form state. Never throws. */
export function draftFromText(text: string, options: { ocr?: boolean } = {}): ImportDraft {
  return draftFromParsed(parseRecipeText(text, options))
}

/** The unparsed lines still present in the ingredients text, so a fixed line stops being flagged. */
export function stillUnparsed(unparsedLines: readonly string[], ingredientsText: string): string[] {
  const present = new Set(
    ingredientsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  )
  return unparsedLines.filter((l) => present.has(l))
}

/** True when the form holds anything the user typed or imported (used before an import replaces it). */
export function formHasContent(f: {
  title: string
  description: string
  sourceUrl?: string
  ingredients: string
  instructions: string
  tags: readonly string[]
}): boolean {
  return (
    f.title.trim() !== '' ||
    f.description.trim() !== '' ||
    (f.sourceUrl ?? '').trim() !== '' ||
    f.ingredients.trim() !== '' ||
    f.instructions.trim() !== '' ||
    f.tags.length > 0
  )
}
