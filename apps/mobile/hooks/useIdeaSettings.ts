import { useCallback, useMemo } from 'react'
import { Alert } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import type { Driver } from '../lib/db/driver'
import { logError } from '../lib/logger'
import { clearDismissed, loadIdeaSettings, saveDismissed, saveIdeasEnabled, saveNeverSuggest, type IdeaSettings } from '../lib/recipe-ideas/store'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const RECIPE_IDEAS_KEY = ['recipe-ideas'] as const

/** `useIdeaSettings` with the state of the read, for a screen that must say when it failed. */
export function useIdeaSettingsQuery() {
  return useQuery({ queryKey: RECIPE_IDEAS_KEY, queryFn: async () => loadIdeaSettings(await getDb()) })
}

/** What is suggested on this device and what is not (kv; docs/specs/recipe-ideas.md 5.7). Undefined until read, and when it cannot be read. */
export function useIdeaSettings(): IdeaSettings | undefined {
  return useIdeaSettingsQuery().data
}

export interface IdeaSettingsActions {
  setEnabled: (on: boolean) => Promise<boolean>
  setNever: (recipeId: string, never: boolean) => Promise<boolean>
  /** Away through `day`, the day of the meal it was suggested for. */
  dismiss: (recipeId: string, day: string, today: string) => Promise<boolean>
  showAgain: () => Promise<boolean>
}

/** Each change shows at once and is then written; false, with an alert, when it could not be saved. */
export function useIdeaSettingsActions(): IdeaSettingsActions {
  const queryClient = useQueryClient()
  const change = useCallback(
    async (shown: (was: IdeaSettings) => IdeaSettings, write: (d: Driver) => Promise<void>): Promise<boolean> => {
      queryClient.setQueryData<IdeaSettings>(RECIPE_IDEAS_KEY, (was) => was && shown(was))
      try {
        await write(await getDb())
        return true
      } catch (err) {
        logError('ideas', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: RECIPE_IDEAS_KEY })
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
        return false
      }
    },
    [queryClient]
  )
  return useMemo(
    () => ({
      setEnabled: (on) => change((s) => ({ ...s, enabled: on }), (d) => saveIdeasEnabled(d, on)),
      setNever: (id, never) =>
        change((s) => ({ ...s, never: [...s.never.filter((x) => x !== id), ...(never ? [id] : [])] }), (d) => saveNeverSuggest(d, id, never)),
      dismiss: (id, day, today) => change((s) => ({ ...s, dismissed: { ...s.dismissed, [id]: day } }), (d) => saveDismissed(d, id, day, today)),
      showAgain: () => change((s) => ({ ...s, dismissed: {} }), clearDismissed),
    }),
    [change]
  )
}
