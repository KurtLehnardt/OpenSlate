import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createChoiceMemory } from './session'

describe('choice memory (this visit only)', () => {
  it('remembers a choice by the item text, ignoring case and spacing', () => {
    const m = createChoiceMemory()
    m.set('Whole  Milk', '0001')
    expect(m.get(' whole milk ')).toBe('0001')
    expect(m.get('eggs')).toBeUndefined()
  })
  it('forgets everything on clear', () => {
    const m = createChoiceMemory()
    m.set('milk', '1')
    m.set('eggs', '2')
    expect(m.size).toBe(2)
    m.clear()
    expect(m.size).toBe(0)
    expect(m.get('milk')).toBeUndefined()
  })
  it('never touches the database, the Keychain or the file system', () => {
    const src = readFileSync(join(import.meta.dirname, 'session.ts'), 'utf8')
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/import\s/)
    expect(code).not.toMatch(/SecureStore|kvSet|expo-sqlite|FileSystem|localStorage|AsyncStorage/)
  })
})
