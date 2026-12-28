import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-file-system', async () => (await import('../db/testing/fake-fs')).fakeExpoFileSystem)

import { fakeFs } from '../db/testing/fake-fs'
import { removingLeftovers } from './picker-copies'

beforeEach(() => fakeFs.reset())

describe('removingLeftovers', () => {
  it('hands on what the picker answers and removes nothing', async () => {
    fakeFs.dirs.add('/cache/ImagePicker')
    const picked = await removingLeftovers(async () => {
      fakeFs.files.set('/cache/ImagePicker/new.jpg', 1)
      return 'ok'
    })
    expect(picked).toBe('ok')
    expect([...fakeFs.files.keys()]).toEqual(['/cache/ImagePicker/new.jpg'])
  })

  it('removes the copies of a failed picker, but not the pages that were there', async () => {
    fakeFs.dirs.add('/cache/ImagePicker')
    fakeFs.files.set('/cache/ImagePicker/page1.jpg', 1)
    fakeFs.files.set('/cache/other.jpg', 1)
    const failing = removingLeftovers(async () => {
      fakeFs.files.set('/cache/ImagePicker/half.jpg', 1)
      throw new Error('one photo could not be copied')
    })
    await expect(failing).rejects.toThrow('could not be copied')
    expect([...fakeFs.files.keys()].sort()).toEqual(['/cache/ImagePicker/page1.jpg', '/cache/other.jpg'])
  })

  it('does not mind a missing folder', async () => {
    await expect(removingLeftovers(() => Promise.reject(new Error('busy')))).rejects.toThrow('busy')
  })
})
