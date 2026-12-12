import { describe, expect, it } from 'vitest'
import { currentBackupJob, endBackupJob, subscribeBackupJob, tryStartBackupJob } from './busy'

describe('backup lock', () => {
  it('a listener that throws neither keeps the lock held nor stops the other listeners', () => {
    const seen: (string | null)[] = []
    const offBad = subscribeBackupJob(() => {
      throw new Error('broken subscriber')
    })
    const offGood = subscribeBackupJob(() => void seen.push(currentBackupJob()))
    try {
      expect(tryStartBackupJob('restore')).toBe(true)
      expect(tryStartBackupJob('erase')).toBe(false)
      endBackupJob('restore')
      expect(currentBackupJob()).toBeNull()
      expect(seen).toEqual(['restore', null])
      expect(tryStartBackupJob('erase')).toBe(true)
      endBackupJob('erase')
    } finally {
      offBad()
      offGood()
    }
  })

  it('only the holder can release it', () => {
    expect(tryStartBackupJob('backup')).toBe(true)
    endBackupJob('restore')
    expect(currentBackupJob()).toBe('backup')
    endBackupJob('backup')
    expect(currentBackupJob()).toBeNull()
  })
})
