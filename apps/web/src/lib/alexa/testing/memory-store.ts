/** The store of the tests: the same rules as supabase-store.ts, in memory. */
import type { AlexaLink, AlexaStore, WaitingCommand } from '../store'

interface Row {
  id: string
  user: string
  token: string | null
  code: string | null
  codeExpires: string | null
  tries: number
  snapshot: string | null
  seenAt: string | null
}

export function memoryStore() {
  const links: Row[] = []
  const commands: (WaitingCommand & { linkId: string })[] = []
  const linkOf = (row: Row | undefined): AlexaLink | null => (row ? { id: row.id, connected: row.token !== null, snapshot: row.snapshot, seenAt: row.seenAt } : null)
  const byId = (id: string) => links.find((l) => l.id === id)
  const drop = (gone: (l: Row) => boolean) => {
    for (const row of links.filter(gone)) {
      links.splice(links.indexOf(row), 1)
      for (const c of commands.filter((one) => one.linkId === row.id)) commands.splice(commands.indexOf(c), 1)
    }
  }
  const store: AlexaStore = {
    linkOfUser: async (hash) => linkOf(links.find((l) => l.user === hash)),
    linkOfToken: async (hash) => linkOf(links.find((l) => l.token === hash)),
    async offerCode(user, code, codeExpires) {
      const row = links.find((l) => l.user === user)
      if (row) Object.assign(row, { code, codeExpires, tries: 0 })
      else links.push({ id: `link-${links.length + 1}`, user, token: null, code, codeExpires, tries: 0, snapshot: null, seenAt: null })
    },
    pendingCodes: async (now) => links.flatMap((l) => (l.code && l.codeExpires! > now ? [{ linkId: l.id, codeHash: l.code, tries: l.tries }] : [])),
    async countTry({ linkId, codeHash, tries }) {
      const row = byId(linkId)
      if (!row || row.code !== codeHash || row.tries !== tries) return false
      row.tries++
      return true
    },
    async connect({ linkId, codeHash }, token, now) {
      const row = byId(linkId)
      if (!row || row.code !== codeHash) return false
      Object.assign(row, { token, code: null, codeExpires: null, tries: 0, snapshot: null, seenAt: now })
      for (const c of commands.filter((one) => one.linkId === linkId)) commands.splice(commands.indexOf(c), 1)
      return true
    },
    seen: async (id, now) => void Object.assign(byId(id)!, { seenAt: now }),
    saveSnapshot: async (id, snapshot, now) => void Object.assign(byId(id)!, { snapshot, seenAt: now }),
    commands: async (linkId, since, limit) =>
      commands.filter((c) => c.linkId === linkId && c.at > since).sort((a, b) => a.at.localeCompare(b.at)).slice(0, limit).map(({ id, at, body }) => ({ id, at, body })),
    async addCommand(linkId, command) {
      if (!commands.some((c) => c.id === command.id)) commands.push({ linkId, ...command })
    },
    async removeCommands(linkId, ids) {
      for (const c of commands.filter((one) => one.linkId === linkId && ids.includes(one.id))) commands.splice(commands.indexOf(c), 1)
    },
    removeLink: async (id) => drop((l) => l.id === id),
    removeUnused: async (since) => drop((l) => (l.seenAt !== null && l.seenAt < since) || (l.token === null && l.codeExpires! < since)),
  }
  return { store, links, commands }
}
