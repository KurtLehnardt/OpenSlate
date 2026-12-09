import { useCallback, useEffect, useRef, useState } from 'react'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { toggleCollapsed } from '../lib/tasks-group'
import { loadCollapsedGroups, saveCollapsedGroups } from '../lib/tasks-group-state'

/**
 * The Tasks sections the user collapsed, remembered in kv on this device.
 * Starts empty (all open) and fills in once kv is read; a toggle made before
 * that wins over the stored value for its own key and is saved with the rest.
 */
export function useCollapsedTaskGroups(): { collapsed: ReadonlySet<string>; toggle: (key: string) => void } {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const latest = useRef<ReadonlySet<string>>(collapsed)
  const touched = useRef(new Set<string>())

  useEffect(() => {
    let cancelled = false
    getDb()
      .then(loadCollapsedGroups)
      .then((stored) => {
        if (cancelled) return
        // Keys toggled before the read finished keep their toggled state.
        const merged = new Set(stored)
        for (const key of touched.current) {
          if (latest.current.has(key)) merged.add(key)
          else merged.delete(key)
        }
        latest.current = merged
        setCollapsed(merged)
      })
      .catch((err) => logError('tasks', err, { op: 'load-collapsed' }))
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = useCallback((key: string) => {
    const next = toggleCollapsed(latest.current, key)
    touched.current.add(key)
    latest.current = next
    setCollapsed(next)
    getDb()
      .then((d) => saveCollapsedGroups(d, next))
      .catch((err) => logError('tasks', err, { op: 'save-collapsed' }))
  }, [])

  return { collapsed, toggle }
}
