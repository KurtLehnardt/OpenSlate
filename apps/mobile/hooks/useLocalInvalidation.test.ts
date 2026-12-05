import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ALL_TABLES } from '../lib/db/bus'
import { SYNCED_TABLES } from '../lib/db/migrations'
import { HOUSEHOLD_CONTEXT_TABLES, LOCAL_TABLE_QUERY_KEYS, planInvalidation } from './useLocalInvalidation'

const sorted = (xs: string[]) => [...xs].sort()

describe('planInvalidation (local table -> query keys)', () => {
  it('maps one table to its keys', () => {
    expect(planInvalidation(['events'])).toEqual({ keys: ['events', 'event'], household: false })
    expect(sorted(planInvalidation(['reward_redemptions']).keys)).toEqual(
      sorted(['rewards', 'reward-redemptions', 'star-balances'])
    )
  })

  it('dedupes keys across tables', () => {
    const { keys } = planInvalidation(['lists', 'list_items', 'lists'])
    expect(sorted(keys)).toEqual(['list-detail', 'lists'])
  })

  it('refreshes event views (joined member name/color) and balances when members change', () => {
    const plan = planInvalidation(['members'])
    expect(plan.household).toBe(true)
    for (const key of ['events', 'event', 'star-balances']) expect(plan.keys).toContain(key)
  })

  it('flags HouseholdContext for households, which has no query keys', () => {
    expect(planInvalidation(['households'])).toEqual({ keys: [], household: true })
  })

  it('ignores tables nobody queries', () => {
    expect(planInvalidation(['kv', 'change_log', 'notification_prefs'])).toEqual({ keys: [], household: false })
  })

  it('ALL_TABLES invalidates every key and the household', () => {
    const plan = planInvalidation([ALL_TABLES])
    const every = new Set(Object.values(LOCAL_TABLE_QUERY_KEYS).flat())
    expect(sorted(plan.keys)).toEqual(sorted([...every]))
    expect(plan.household).toBe(true)
  })

  it('covers every synced local table', () => {
    for (const table of SYNCED_TABLES) {
      const covered = table in LOCAL_TABLE_QUERY_KEYS || HOUSEHOLD_CONTEXT_TABLES.includes(table)
      expect(covered, table).toBe(true)
    }
  })

  it('has no synced_events entry (dropped locally)', () => {
    expect('synced_events' in LOCAL_TABLE_QUERY_KEYS).toBe(false)
  })

  it('keeps every key useRealtime invalidates for the tables both know', () => {
    // useRealtime imports supabase, so read its mapping as text rather than import it.
    const src = readFileSync(new URL('./useRealtime.ts', import.meta.url), 'utf8')
    const block = /const TABLE_QUERY_KEYS[^{]*\{([\s\S]*?)\n\}/.exec(src)?.[1] ?? ''
    const entries = [...block.matchAll(/^\s*(\w+):\s*\[([^\]]*)\]/gm)]
    expect(entries.length).toBeGreaterThan(5)
    for (const [, table, list] of entries) {
      if (table === 'synced_events') continue
      const keys = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1])
      for (const key of keys) expect(LOCAL_TABLE_QUERY_KEYS[table], `${table} -> ${key}`).toContain(key)
    }
  })
})
