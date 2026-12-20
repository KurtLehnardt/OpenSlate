import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import {
  addWeekToList,
  undoWeekToList,
  type WeekAdded,
  type WeekApplyResult,
  type WeekRow,
} from '../../lib/meal-plan/week-groceries';

/**
 * Add the confirmed rows of the week preview to a shopping list, in one
 * transaction (lib/meal-plan/week-groceries.ts). An expected problem comes back
 * as `{ ok: false }` and writes nothing; an unexpected failure rolls back and
 * rejects. The db bus (useLocalInvalidation) refetches the lists after the
 * commit; the invalidations here cover a screen mounted without it.
 */
export function useAddWeekToList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();
  return useMutation({
    mutationFn: async ({ listId, rows }: { listId: string; rows: readonly WeekRow[] }): Promise<WeekApplyResult> => {
      const repos = await getRepos();
      return addWeekToList(repos, listId, rows);
    },
    onSuccess: (res) => {
      if (!res.ok) return;
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', res.result.listId] });
    },
  });
}

/** Revert what `useAddWeekToList` wrote (one transaction). */
export function useUndoWeekToList() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();
  return useMutation({
    mutationFn: async (done: WeekAdded) => {
      const repos = await getRepos();
      return undoWeekToList(repos, done);
    },
    onSuccess: (_res, done) => {
      queryClient.invalidateQueries({ queryKey: ['lists', household?.id] });
      queryClient.invalidateQueries({ queryKey: ['list-detail', done.listId] });
    },
  });
}
