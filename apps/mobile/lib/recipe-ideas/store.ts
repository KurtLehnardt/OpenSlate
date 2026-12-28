/**
 * The settings of the recipe ideas in kv, this device only, never synced (docs/specs/recipe-ideas.md 5.7 and 11).
 * 'ideas.enabled' and 'ideas.never' are in BACKUP_KV_KEYS; 'ideas.dismissed' is not. A value that is broken or missing
 * reads as the default. Each change is read and written in one transaction, so two quick taps cannot undo each other.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'

export interface IdeaSettings {
  /** "Suggest meals". On unless somebody turned it off. */
  enabled: boolean
  /** "Never suggest": recipe ids, the latest last. */
  never: string[]
  /** "Not tonight": recipe id -> the last day it stays away, `YYYY-MM-DD`. */
  dismissed: Record<string, string>
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function stored(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? 'null')
  } catch {
    return null
  }
}

function parseNever(raw: string | null): string[] {
  const value = stored(raw)
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))] : []
}

function parseDismissed(raw: string | null): Record<string, string> {
  const value = stored(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string' && DAY.test(e[1])))
}

export async function loadIdeaSettings(d: Driver): Promise<IdeaSettings> {
  return {
    enabled: (await kvGet(d, KV_KEYS.ideasEnabled)) !== '0',
    never: parseNever(await kvGet(d, KV_KEYS.ideasNever)),
    dismissed: parseDismissed(await kvGet(d, KV_KEYS.ideasDismissed)),
  }
}

/** The recipes that were put aside and are still away on `today`. */
export const dismissedOn = (dismissed: Readonly<Record<string, string>>, today: string): string[] =>
  Object.keys(dismissed).filter((id) => dismissed[id]! >= today)

export async function saveIdeasEnabled(d: Driver, on: boolean): Promise<void> {
  await kvSet(d, KV_KEYS.ideasEnabled, on ? '1' : '0')
}

/** "Never suggest", or "Suggest again". */
export async function saveNeverSuggest(d: Driver, recipeId: string, never: boolean): Promise<void> {
  await d.tx(async (t) => {
    const others = parseNever(await kvGet(t, KV_KEYS.ideasNever)).filter((id) => id !== recipeId)
    await kvSet(t, KV_KEYS.ideasNever, JSON.stringify(never ? [...others, recipeId] : others))
  })
}

/** "Not tonight": away through `day`, the day of the meal. What was put aside before `today` is forgotten. */
export async function saveDismissed(d: Driver, recipeId: string, day: string, today: string): Promise<void> {
  await d.tx(async (t) => {
    const kept = Object.entries(parseDismissed(await kvGet(t, KV_KEYS.ideasDismissed))).filter(([, through]) => through >= today)
    await kvSet(t, KV_KEYS.ideasDismissed, JSON.stringify({ ...Object.fromEntries(kept), [recipeId]: day }))
  })
}

/** "Show them again". */
export async function clearDismissed(d: Driver): Promise<void> {
  await kvSet(d, KV_KEYS.ideasDismissed, '{}')
}
