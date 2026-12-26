/**
 * Random family life (issue #416, docs/specs/household-sync.md 16.6): the simulated household of ./testing/family, with
 * people who do ordinary things for some days, drawn from a seed. At the end everybody is online and synced, and the
 * household must be what the people entered. A failure prints the seed and the family's diary.
 *
 *   FAMILY_SEEDS=1-200 FAMILY_MOMENTS=60 pnpm exec vitest run lib/sync/family-random.test.ts
 */
import { describe, expect, it, vi } from 'vitest'
import { Family, KNOWN_FAULTS } from './testing/family/family'
import { Rng } from './testing/family/household'
import { Life, type LifeStats } from './testing/family/life'

vi.mock('expo-secure-store', () => import('./testing/family/keychain'))
vi.mock('../db/expo-driver', () => ({
  openExpoDriver: async () => {
    throw new Error('a simulated device opens its own database')
  },
}))

/** "1-20,40" to [1, ..., 20, 40]. */
function parseSeeds(spec: string): number[] {
  return spec.split(',').flatMap((part) => {
    const [from, to] = part.split('-').map(Number)
    return to === undefined ? [from] : Array.from({ length: to - from + 1 }, (_, i) => from + i)
  })
}

const SEEDS = parseSeeds(process.env.FAMILY_SEEDS || '1-20')
const MOMENTS = Number(process.env.FAMILY_MOMENTS ?? 60)
/** Names of actions to leave out, comma separated: which one does a fault need? */
const WITHOUT = new Set<string>((process.env.FAMILY_WITHOUT ?? '').split(',').filter(Boolean))
const setDate = (ms: number | null) => void (ms === null ? vi.useRealTimers() : vi.setSystemTime(ms))

const ran: (LifeStats & { met: Family['house']['met']; began: Family['began']; redeemed: number })[] = []
/** The seeds in which each known fault came up. */
const known = new Map<string, number[]>()

async function live(seed: number): Promise<{ faults: string[]; story: string }> {
  // The clock of each device is up to two minutes ahead or behind, so two of them can be four minutes apart.
  const clocks = new Rng(seed ^ 0xc10c)
  const skew = () => clocks.int(240_000) - 120_000
  let f: Family | null = null
  try {
    f = await Family.sharing({ seed, setDate, skews: [skew(), skew(), skew()] })
    f.house.traced = process.env.FAMILY_TRACE === '1'
    const life = new Life(f, WITHOUT)
    for (let i = 0; i < MOMENTS; i++) await life.moment()
    f.house.note('--- everybody comes home ---')
    await f.everybodyBack()
    const redeemed = [...f.record.entries.keys()].filter((name) => name.startsWith('reward_redemptions:')).length
    ran.push({ ...life.stats, met: f.house.met, began: f.began, redeemed })
    return { faults: await f.faults(), story: f.story() }
  } catch (err) {
    return { faults: [`the test itself failed: ${err instanceof Error ? err.stack : String(err)}`], story: f?.story() ?? 'the family was not set up' }
  } finally {
    f?.dispose()
  }
}

describe('a family lives with the app for some days, and nothing they entered is lost', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}`, async () => {
      const { faults: all, story } = await live(seed)
      const faults = all.filter((x) => !KNOWN_FAULTS.some((k) => k.is.test(x)))
      for (const k of KNOWN_FAULTS) if (all.some((x) => k.is.test(x))) known.set(k.name, [...(known.get(k.name) ?? []), seed])
      if (faults.length > 0) throw new Error(`seed ${seed}: ${faults.length} faults\n${faults.map((x) => `- ${x}`).join('\n')}\n\nThe diary:\n${story}`)
    }, 120_000)
  }

  it('the seeds went through everything that can happen to a device', () => {
    const total = (pick: (s: (typeof ran)[number]) => number) => ran.reduce((n, s) => n + pick(s), 0)
    const totals = {
      closed: total((s) => s.closed),
      offline: total((s) => s.offline),
      turnedOff: total((s) => s.turnedOff),
      left: total((s) => s.left),
      between: total((s) => s.between),
      replaced: total((s) => s.began.replace),
      merged: total((s) => s.began.merge),
      stoppedUploads: total((s) => s.stopped),
      actionsDuringUpload: total((s) => s.duringUpload),
      lostAnswers: total((s) => s.met.lostAnswers),
      refusedSaves: total((s) => s.met.refusedSaves),
      redeemed: total((s) => s.redeemed),
    }
    if (process.env.FAMILY_SEEDS) return void process.stdout.write(`totals: ${JSON.stringify(totals)}\nknown faults: ${JSON.stringify([...known])}\n`)
    for (const [what, n] of Object.entries(totals)) expect(n, what).toBeGreaterThan(0)
  })
})
