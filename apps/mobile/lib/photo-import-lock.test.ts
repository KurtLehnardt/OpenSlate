import { afterEach, describe, expect, it } from 'vitest'
import { isImportLockHeld, releaseImportLock, tryAcquireImportLock } from './photo-import-lock'

afterEach(() => releaseImportLock())

describe('import lock', () => {
  it('lets one holder in at a time, across callers', () => {
    expect(tryAcquireImportLock()).toBe(true)
    expect(isImportLockHeld()).toBe(true)
    expect(tryAcquireImportLock()).toBe(false)
    releaseImportLock()
    expect(isImportLockHeld()).toBe(false)
    expect(tryAcquireImportLock()).toBe(true)
  })
})
