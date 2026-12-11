import { useCallback, useMemo } from 'react';
import { getRepos } from '../../lib/db/client';
import { useHousehold } from '../../contexts/HouseholdContext';
import type { PantryItemPatch, PantryItemRecord } from '../../lib/db/rows';
import { addConfirmation, findByName, restorePlan, type AddLinePlan } from '../../lib/pantry-view';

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

  /**
   * Put a removed item back (Undo). Compares with the row that exists NOW: when
   * the name was added again meanwhile the old values are merged in (see restorePlan).
   */
  const restore = useCallback(async (item: PantryItemRecord): Promise<PantryItemRecord> => {
    const repos = await getRepos();
    const current = (await repos.pantry.list(item.household_id)).find((i) => i.name_key === item.name_key);
    return repos.pantry.upsert(restorePlan(item, current));
  }, []);

  return useMemo(() => ({ addLine, plusOne, update, remove, restore }), [addLine, plusOne, update, remove, restore]);
}
