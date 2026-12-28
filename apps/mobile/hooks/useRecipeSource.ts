import { useCallback } from 'react'
import { Alert } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { loadRecipeSource, saveRecipeSource, type RecipeSource } from '../lib/recipe-ideas/source'
import { RECIPE_IDEAS_KEY } from './useIdeaSettings'

/** Below the key of the other settings, so the db bus invalidates it with them. */
const RECIPE_SOURCE_KEY = [...RECIPE_IDEAS_KEY, 'source'] as const

/** What writes new recipes on this device. 'off' until read, and when it cannot be read. */
export function useRecipeSource(): { source: RecipeSource; setSource: (source: RecipeSource) => Promise<void> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: RECIPE_SOURCE_KEY, queryFn: async () => loadRecipeSource(await getDb()) })
  const setSource = useCallback(
    async (source: RecipeSource) => {
      try {
        await saveRecipeSource(await getDb(), source)
        queryClient.setQueryData<RecipeSource>(RECIPE_SOURCE_KEY, source)
      } catch (err) {
        logError('ideas', err, { op: 'save-source' })
        Alert.alert('Could not save', 'Please try again.')
      }
    },
    [queryClient]
  )
  return { source: data ?? 'off', setSource }
}
