import { useQuery } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getRepos } from '../../lib/db/client'
import type { IcsSubscription } from '../../lib/db/repos/types'

/** The household's calendar subscriptions, oldest first. Refreshed when the table changes (hooks/useLocalInvalidation.ts). */
export function useIcsSubscriptionsQuery() {
  const { household } = useHousehold()
  const householdId = household?.id
  return useQuery({
    queryKey: ['ics-subscriptions', householdId],
    queryFn: async (): Promise<IcsSubscription[]> => (await getRepos()).icsSubscriptions.list(householdId!),
    enabled: !!householdId,
  })
}
