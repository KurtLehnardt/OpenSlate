/**
 * Emoji avatars (#257) in the simulated family (./testing/family): the wall iPad and two parents' phones, each using
 * the app's own editMember and the real sync runtime.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Family } from './testing/family/family'

vi.mock('expo-secure-store', () => import('./testing/family/keychain'))
vi.mock('../db/expo-driver', () => ({
  openExpoDriver: async () => {
    throw new Error('a simulated device opens its own database')
  },
}))

const MINUTE = 60_000
const setDate = (ms: number | null) => void (ms === null ? vi.useRealTimers() : vi.setSystemTime(ms))

const families: Family[] = []
afterEach(() => {
  for (const f of families.splice(0)) f.dispose()
})

async function sharing(): Promise<Family> {
  const f = await Family.sharing({ setDate })
  families.push(f)
  return f
}

const pictures = (f: Family) =>
  f.devices.map((d) => d.read<{ name: string; avatar_url: string | null }>('SELECT name, avatar_url FROM members WHERE deleted_at IS NULL ORDER BY name'))

/** Every device shows these pictures, and nothing at all is wrong in the household. */
async function everyDevice(f: Family, expected: Record<'Ann' | 'Ben' | 'Cleo', string | null>): Promise<void> {
  await f.everybodyBack()
  for (const rows of pictures(f)) expect(Object.fromEntries(rows.map((r) => [r.name, r.avatar_url])), f.story()).toEqual(expected)
  expect(await f.faults(), `${f.story()}\n`).toEqual([])
}

describe('emoji avatars across the family', () => {
  it('chosen, changed and taken away on one device, seen on all', async () => {
    const f = await sharing()
    await f.wall.editMember(f.members.cleo, { avatar: '🦊' })
    await f.ann.editMember(f.members.ann, { avatar: '🐼' })
    await everyDevice(f, { Ann: 'emoji:🐼', Ben: null, Cleo: 'emoji:🦊' })

    await f.house.wait(MINUTE)
    await f.ben.editMember(f.members.cleo, { avatar: '🐸' })
    await everyDevice(f, { Ann: 'emoji:🐼', Ben: null, Cleo: 'emoji:🐸' })

    await f.house.wait(MINUTE)
    await f.wall.editMember(f.members.cleo, { avatar: null })
    await everyDevice(f, { Ann: 'emoji:🐼', Ben: null, Cleo: null })
  })

  it('chosen while offline, with a rename of somebody else on another device meanwhile: both arrive', async () => {
    const f = await sharing()
    f.phoneB.online = false
    await f.ben.editMember(f.members.ben, { avatar: '🤖' })
    await f.wall.editMember(f.members.cleo, { name: 'Cleopatra' })
    await f.everybodyBack()
    for (const rows of pictures(f)) {
      expect(rows.map((r) => [r.name, r.avatar_url]), f.story()).toEqual([
        ['Ann', null],
        ['Ben', 'emoji:🤖'],
        ['Cleopatra', null],
      ])
    }
    expect(await f.faults(), `${f.story()}\n`).toEqual([])
  })
})
