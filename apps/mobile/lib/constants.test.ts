import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GITHUB_REPO_URL, PRIVACY_URL } from './constants'

const repoRoot = resolve(import.meta.dirname, '../../..')

describe('PRIVACY_URL', () => {
  it('points at PRIVACY.md on the main branch of the repository', () => {
    expect(PRIVACY_URL).toBe('https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md')
    expect(PRIVACY_URL.startsWith(`${GITHUB_REPO_URL}/`)).toBe(true)
  })

  it('is a public https address, not a reserved placeholder domain', () => {
    expect(PRIVACY_URL.startsWith('https://')).toBe(true)
    expect(PRIVACY_URL).not.toMatch(/\.invalid\b/)
  })
})

describe('privacy policy files', () => {
  const canonical = readFileSync(resolve(repoRoot, 'PRIVACY.md'), 'utf8')

  it('keeps docs/privacy-policy.md identical to PRIVACY.md', () => {
    expect(readFileSync(resolve(repoRoot, 'docs/privacy-policy.md'), 'utf8')).toBe(canonical)
  })

  it('has no placeholder text left in it', () => {
    expect(canonical).not.toMatch(/\[CONTACT|PLACEHOLDER|TODO|\[CONFIRM\]|\[LEGAL ENTITY\]/)
  })
})
