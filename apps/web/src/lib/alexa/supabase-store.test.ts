/** What the store asks of Supabase. Each statement may touch only the row it was given, except the two that clean up. */
import { describe, expect, it } from 'vitest'
import { AlexaStoreError, supabaseStore } from './supabase-store'

type Call = [string, ...unknown[]]
/** Records the calls of one statement after the other, and answers each with the next of `answers`. */
function recorder(answers: { data?: unknown; error?: { code?: string; message?: string } | null }[] = []) {
  const statements: Call[][] = []
  const from = (table: string) => {
    const calls: Call[] = [['from', table]]
    statements.push(calls)
    const answer = { data: null, error: null, ...answers[statements.length - 1] }
    const chain: object = new Proxy({}, {
      get: (_target, name: string) => (name === 'then' ? (resolve: (v: unknown) => void) => resolve(answer) : (...args: unknown[]) => (calls.push([name, ...args]), chain)),
    })
    return chain
  }
  return { statements, store: supabaseStore({ from } as never) }
}

describe('supabaseStore', () => {
  it('finds a link by a hash only', async () => {
    const row = { id: 'l', token_hash: 't', snapshot: 's', seen_at: 'x' }
    const { store, statements } = recorder([{ data: row }, { data: { ...row, token_hash: null } }, {}])
    expect(await store.linkOfUser('u')).toEqual({ id: 'l', connected: true, snapshot: 's', seenAt: 'x' })
    expect((await store.linkOfToken('t'))?.connected).toBe(false)
    expect(await store.linkOfToken('t')).toBeNull()
    expect(statements[0]).toContainEqual(['eq', 'user_hash', 'u'])
    expect(statements[1]).toContainEqual(['eq', 'token_hash', 't'])
  })

  it('counts a try only for the number that was read', async () => {
    const code = { linkId: 'l', codeHash: 'c', tries: 2 }
    const { store, statements } = recorder([{ data: [{ id: 'l' }] }, { data: [] }])
    expect([await store.countTry(code), await store.countTry(code)]).toEqual([true, false])
    expect(statements[0]).toEqual([['from', 'alexa_links'], ['update', { code_tries: 3 }], ['eq', 'id', 'l'], ['eq', 'code_hash', 'c'], ['eq', 'code_tries', 2], ['select', 'id']])
  })

  it('uses a code up, and removes what waited only when it was still there', async () => {
    const code = { linkId: 'l', codeHash: 'c', tries: 1 }
    const used = recorder([{ data: [{ id: 'l' }] }])
    expect(await used.store.connect(code, 't', 'now')).toBe(true)
    expect(used.statements[0]).toContainEqual(['eq', 'code_hash', 'c'])
    expect(used.statements[1]).toEqual([['from', 'alexa_commands'], ['delete'], ['eq', 'link_id', 'l']])
    const gone = recorder([{ data: [] }])
    expect(await gone.store.connect(code, 't', 'now')).toBe(false)
    expect(gone.statements).toHaveLength(1)
  })

  it('changes and removes nothing without naming the link', async () => {
    const { store, statements } = recorder()
    await store.seen('l', 'now')
    await store.saveSnapshot('l', 's', 'now')
    await store.commands('l', 'since', 5)
    await store.removeCommands('l', ['a'])
    await store.removeLink('l')
    for (const calls of statements) expect(calls.some(([name, column, value]) => name === 'eq' && (column === 'id' || column === 'link_id') && value === 'l')).toBe(true)
    await store.addCommand('l', { id: 'a', at: 'now', body: 'b' })
    expect(statements[5][1]).toEqual(['upsert', { id: 'a', link_id: 'l', said_at: 'now', body: 'b' }, { onConflict: 'id', ignoreDuplicates: true }])
  })

  it('cleans up only what is older', async () => {
    const { store, statements } = recorder()
    await store.removeUnused('since')
    expect(statements).toEqual([
      [['from', 'alexa_links'], ['delete'], ['lt', 'seen_at', 'since']],
      [['from', 'alexa_links'], ['delete'], ['is', 'token_hash', null], ['lt', 'code_expires_at', 'since']],
    ])
  })

  it('an error has its code and not its message', async () => {
    const { store } = recorder([{ error: { code: '42P01', message: 'milk' } }, { error: { code: 'milk and eggs' } }])
    await expect(store.linkOfUser('u')).rejects.toThrow(new AlexaStoreError('42P01').message)
    await expect(store.linkOfUser('u')).rejects.toThrow('Alexa store: unknown')
  })
})
