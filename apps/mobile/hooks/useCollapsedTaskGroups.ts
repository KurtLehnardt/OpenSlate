import { useCallback, useEffect, useMemo, useState } from 'react'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { createCollapsedStore, type CollapsedStore } from '../lib/collapsed-store'
import { collapsedForHousehold, collapsedStorageKey, keepCollapsedKey } from '../lib/tasks-group'
import { loadCollapsedGroups, saveCollapsedGroups } from '../lib/tasks-group-state'

/**
 * The Tasks sections the user collapsed for this household, remembered in kv
 * on this device (rules in lib/collapsed-store). `currentGroupKeys` are the
 * group keys of ALL the household's tasks (not the filtered ones), or null
 * while tasks are loading; stored keys of this household that no group uses
 * any more are pruned once it is known.
 */
export function useCollapsedTaskGroups(
  householdId: string | undefined,
  currentGroupKeys: ReadonlySet<string> | null,
): { collapsed: ReadonlySet<string>; toggle: (groupKey: string) => void } {
  const [store] = useState<CollapsedStore>(() =>
    createCollapsedStore({
      load: async () => loadCollapsedGroups(await getDb()),
      save: async (keys) => saveCollapsedGroups(await getDb(), keys),
      onError: (op, err) => logError('tasks', err, { op: `${op}-collapsed` }),
    })
  )
  const [stored, setStored] = useState<ReadonlySet<string>>(() => store.get())

  useEffect(() => {
    const unsubscribe = store.subscribe(() => setStored(store.get()))
    void store.start()
    return unsubscribe
  }, [store])

  useEffect(() => {
    if (!householdId || !currentGroupKeys) return
    store.prune((key) => keepCollapsedKey(key, householdId, currentGroupKeys))
  }, [store, householdId, currentGroupKeys])

  const collapsed = useMemo(
    () => (householdId ? collapsedForHousehold(stored, householdId) : new Set<string>()),
    [stored, householdId]
  )
  const toggle = useCallback(
    (groupKey: string) => {
      if (householdId) store.toggle(collapsedStorageKey(householdId, groupKey))
    },
    [store, householdId]
  )
  return { collapsed, toggle }
}
