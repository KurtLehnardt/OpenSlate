import { useCallback, useMemo } from 'react';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { PantryItemPatch, PantryItemRecord } from '../../lib/db/rows';
import type { PantryUpsertInput } from '../../lib/db/repos/types';
import { addConfirmation, findByName, type AddLinePlan } from '../../lib/pantry-view';

/**
 * Pantry writes. No cache handling here: the repo emits 'pantry_items' on the
 * db bus and usePantryQuery refetches (hooks/useLocalInvalidation.ts). Each
 * function is stable and throws on failure; the screen shows the message.
 */
export function usePantryActions() {
  const { household } = useHousehold();
  const householdId = household?.id;

  /** Add a parsed line in mode 'add'; resolves the confirmation text and the stored row. */
  const addLine = useCallback(
    async (plan: Extract<AddLinePlan, { ok: true }>) => {
      if (!householdId) throw new Error('No household');
      const repos = await getRepos();
      const before = findByName(await repos.pantry.list(householdId), plan.input.name);
      const item = await repos.pantry.upsert({ household_id: householdId, ...plan.input });
      return { item, message: addConfirmation(plan, before, item) };
    },
    [householdId]
  );

  /**
   * +1 as an add of 1 (mode 'add', so the repo sums onto the amount stored NOW,
   * in its unit), not a value computed from what the row showed when it was
   * tapped: two quick taps, or a sync, cannot lose an increment.
   */
  const plusOne = useCallback(
    async (name: string): Promise<PantryItemRecord> => {
      if (!householdId) throw new Error('No household');
      const repos = await getRepos();
      return repos.pantry.upsert({ household_id: householdId, name, quantity: '1', mode: 'add' });
    },
    [householdId]
  );

  const update = useCallback(async (id: string, patch: PantryItemPatch): Promise<PantryItemRecord | null> => {
    const repos = await getRepos();
    return repos.pantry.update(id, patch);
  }, []);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    const repos = await getRepos();
    return repos.pantry.remove(id);
  }, []);

  /** Put a removed item back (Undo). */
  const restore = useCallback(async (input: PantryUpsertInput): Promise<PantryItemRecord> => {
    const repos = await getRepos();
    return repos.pantry.upsert(input);
  }, []);

  return useMemo(() => ({ addLine, plusOne, update, remove, restore }), [addLine, plusOne, update, remove, restore]);
}
