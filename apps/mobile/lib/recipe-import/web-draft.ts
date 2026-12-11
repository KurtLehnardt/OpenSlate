/**
 * Maps a recipe read from a web page (shared `extractRecipeFromHtml`) to the
 * state of the recipe form, the same ImportDraft the paste screen produces.
 *
 * The page address goes to `sourceUrl`, which the form saves to
 * recipes.source_url (schema v6, #148). Before v6 it was appended to the
 * description as a last line, `Source: <address>`; the v6 migration and the
 * backup upgrade read such lines back into the column (SOURCE_PREFIX is kept
 * for that history). An address the source link rule refuses (not expected:
 * the fetch only allows https) still goes on that line, so it is never lost.
 */
import { parseIngredientLine, suggestTags, type WebRecipeDraft } from '@skylite/shared'
import type { ImportDraft } from './review'
import { checkSourceUrl } from '../recipe-source-url'

/** "75" -> "1 hr 15 min". */
export function formatMinutes(total: number): string {
  const m = Math.round(total)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r === 0 ? `${h} hr` : `${h} hr ${r} min`
}

/** The description line #204 wrote before recipes had a source_url column. */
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
  const link = checkSourceUrl(web.sourceUrl)
  const sourceUrl = link.ok ? link.value : null
  const fallbackLine = !link.ok && web.sourceUrl ? `${SOURCE_PREFIX}${web.sourceUrl}` : ''
  const description = [web.description.trim(), metaLine(web), fallbackLine].filter(Boolean).join('\n')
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
    ...(sourceUrl ? { sourceUrl } : {}),
  }
}
