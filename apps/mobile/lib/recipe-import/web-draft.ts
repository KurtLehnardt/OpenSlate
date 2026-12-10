/**
 * Maps a recipe read from a web page (shared `extractRecipeFromHtml`) to the
 * state of the recipe form, the same ImportDraft the paste screen produces.
 *
 * The recipes table has no source_url column until R2 (#148), so the page
 * address goes into the description as a last line, `Source: <address>`.
 * When R2 lands, this is the one place to move it to the column.
 */
import { parseIngredientLine, suggestTags, type WebRecipeDraft } from '@skylite/shared'
import type { ImportDraft } from './review'

/** "75" -> "1 hr 15 min". */
export function formatMinutes(total: number): string {
  const m = Math.round(total)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r === 0 ? `${h} hr` : `${h} hr ${r} min`
}

export const SOURCE_PREFIX = 'Source: '

function metaLine(web: WebRecipeDraft): string {
  const parts: string[] = []
  if (web.servings) parts.push(`Servings: ${web.servings}`)
  if (web.prepMinutes) parts.push(`Prep: ${formatMinutes(web.prepMinutes)}`)
  if (web.cookMinutes) parts.push(`Cook: ${formatMinutes(web.cookMinutes)}`)
  if (web.totalMinutes) parts.push(`Total: ${formatMinutes(web.totalMinutes)}`)
  return parts.join(' · ')
}

export function draftFromWeb(web: WebRecipeDraft): ImportDraft {
  const description = [web.description.trim(), metaLine(web), web.sourceUrl ? `${SOURCE_PREFIX}${web.sourceUrl}` : '']
    .filter(Boolean)
    .join('\n')
  const tags = suggestTags({
    title: web.title,
    ingredients: web.ingredients,
    steps: web.steps,
    prepTime: web.prepMinutes,
    cookTime: web.cookMinutes,
    totalTime: web.totalMinutes,
    keywords: [...web.keywords, ...web.category, ...web.cuisine],
    truncated: web.truncated,
  })
  const unparsedLines = web.ingredients.filter((l) => parseIngredientLine(l).item.trim() === '').map((l) => l.trim())
  return {
    title: web.title,
    description,
    ingredients: web.ingredients.join('\n'),
    instructions: web.steps.join('\n'),
    tags: [...tags],
    unparsedLines,
    truncated: web.truncated,
    empty: !web.title && web.ingredients.length === 0 && web.steps.length === 0,
    notices: web.warnings,
  }
}
