import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { AI_SECURE_KEYS } = await import('../db/kv')

const repo = join(import.meta.dirname, '../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

/** Whether a text names the address of the provider, compared as a whole host name. */
const namesProvider = (text: string) => (text.match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) ?? []).some((name) => name === 'api.anthropic.com')

/** What the documents say about the AI provider. */
interface Documents {
  policy: string
  dataSafety: string
  appPrivacy: string
}

const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + 1)
  return start < 0 || end < 0 ? '' : text.slice(start, end)
}

/**
 * What is wrong in the documents. While the app cannot send anything (there is no
 * components/ai/aiRuntime.ts) they must call the AI provider planned and not in this version. From the
 * moment it can, they must have their paragraphs, and may no longer call it planned.
 */
export function aiDocumentProblems({ policy, dataSafety, appPrivacy }: Documents, canSend: boolean): string[] {
  const network = between(policy, '### What the app sends over the network', '### Backups')
  const keychain = between(policy, '### Security PIN, Face ID and the Keychain', '### Notifications')
  const children = between(policy, '### Children', '### What the developer receives')
  const planned = between(policy, '### Features that are planned', '## Part 2')
  const notDeclared = /Not in this version, so not declared here:[^\n]*\bAI provider\b/.test(dataSafety)
  const facts: Array<[string, boolean]> = [
    ['PRIVACY.md names the provider address in the network list', namesProvider(network)],
    ['PRIVACY.md names the Keychain item of the key', AI_SECURE_KEYS.every((k) => keychain.includes(k))],
    ['PRIVACY.md speaks of the AI provider in the part about children', /\bAI provider\b|Anthropic/.test(children)],
    ['the checklist item for the AI provider is done', /^- \[x\] AI provider/m.test(policy)],
    ['data-safety.md names the provider address', namesProvider(dataSafety)],
    ['app-privacy.md names the provider', /Anthropic/.test(appPrivacy)],
    ['PRIVACY.md no longer calls the AI provider planned', !/^- An AI provider/m.test(planned)],
    ['data-safety.md no longer says it is not in this version', !notDeclared],
  ]
  return facts.filter(([, done]) => done !== canSend).map(([fact]) => (canSend ? `missing: ${fact}` : `too early: ${fact}`))
}

describe('the privacy documents and the AI provider', () => {
  const documents: Documents = {
    policy: read('PRIVACY.md'),
    dataSafety: read('apps/mobile/store/data-safety.md'),
    appPrivacy: read('apps/mobile/store/app-privacy.md'),
  }

  it('say what this version can do', () => {
    const canSend = existsSync(join(repo, 'apps/mobile/components/ai/aiRuntime.ts'))
    expect(aiDocumentProblems(documents, canSend)).toEqual([])
  })

  it('would be wrong in every point if this version could send something', () => {
    expect(aiDocumentProblems(documents, true)).toHaveLength(8)
  })

  it('says in the policy that the code exists and cannot send', () => {
    expect(documents.policy).toMatch(/`apps\/mobile\/lib\/ai`[^\n]*cannot send anything to an AI provider/)
  })
})
