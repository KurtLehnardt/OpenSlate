/**
 * The store in Supabase: alexa_links and alexa_commands (migration 00046). Nobody but the service role can read them, so
 * who may see which row is decided by the two callers alone: the skill finds a link by the account in a request that
 * Amazon signed, and the app by its bearer token. Every statement below names the link that was found that way.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { AlexaLink, AlexaStore } from './store'

type Row = Pick<Database['public']['Tables']['alexa_links']['Row'], 'id' | 'token_hash' | 'snapshot' | 'seen_at'>
const LINK = 'id, token_hash, snapshot, seen_at'
const linkOf = (row: Row | null): AlexaLink | null => row && { id: row.id, connected: row.token_hash !== null, snapshot: row.snapshot, seenAt: row.seen_at }

/** The message of an error can name values, so only its code goes on. */
export class AlexaStoreError extends Error {
  constructor(code: string | undefined) {
    super(`Alexa store: ${/^[A-Z0-9]{1,10}$/.test(code ?? '') ? code : 'unknown'}`)
    this.name = 'AlexaStoreError'
  }
}
function checked<T>({ data, error }: { data: T; error: { code?: string } | null }): T {
  if (error) throw new AlexaStoreError(error.code)
  return data
}

export function supabaseStore(db: SupabaseClient<Database>): AlexaStore {
  const links = () => db.from('alexa_links')
  const commands = () => db.from('alexa_commands')
  return {
    linkOfUser: async (hash) => linkOf(checked(await links().select(LINK).eq('user_hash', hash).maybeSingle())),
    linkOfToken: async (hash) => linkOf(checked(await links().select(LINK).eq('token_hash', hash).maybeSingle())),
    async offerCode(user_hash, code_hash, code_expires_at) {
      checked(await links().upsert({ user_hash, code_hash, code_expires_at, code_tries: 0 }, { onConflict: 'user_hash' }))
    },
    async pendingCodes(now) {
      const rows = checked(await links().select('id, code_hash, code_tries').not('code_hash', 'is', null).gt('code_expires_at', now).limit(20)) ?? []
      return rows.flatMap((r) => (r.code_hash ? [{ linkId: r.id, codeHash: r.code_hash, tries: r.code_tries }] : []))
    },
    async countTry({ linkId, codeHash, tries }) {
      const rows = checked(await links().update({ code_tries: tries + 1 }).eq('id', linkId).eq('code_hash', codeHash).eq('code_tries', tries).select('id'))
      return (rows ?? []).length === 1
    },
    async connect({ linkId, codeHash }, token_hash, now) {
      const fresh = { token_hash, code_hash: null, code_expires_at: null, code_tries: 0, snapshot: null, seen_at: now }
      const rows = checked(await links().update(fresh).eq('id', linkId).eq('code_hash', codeHash).select('id'))
      if ((rows ?? []).length !== 1) return false
      // What waited was said about the household of the device before.
      checked(await commands().delete().eq('link_id', linkId))
      return true
    },
    async seen(id, seen_at) {
      checked(await links().update({ seen_at }).eq('id', id))
    },
    async saveSnapshot(id, snapshot, seen_at) {
      checked(await links().update({ snapshot, seen_at }).eq('id', id))
    },
    async commands(linkId, since, limit) {
      const rows = checked(await commands().select('id, body, said_at').eq('link_id', linkId).gt('said_at', since).order('said_at').limit(limit)) ?? []
      return rows.map((r) => ({ id: r.id, at: r.said_at, body: r.body }))
    },
    async addCommand(link_id, { id, at, body }) {
      checked(await commands().upsert({ id, link_id, said_at: at, body }, { onConflict: 'id', ignoreDuplicates: true }))
    },
    async removeCommands(linkId, ids) {
      checked(await commands().delete().eq('link_id', linkId).in('id', [...ids]))
    },
    async removeLink(id) {
      checked(await links().delete().eq('id', id))
    },
    async removeUnused(since) {
      checked(await links().delete().lt('seen_at', since))
      checked(await links().delete().is('token_hash', null).lt('code_expires_at', since))
    },
  }
}
