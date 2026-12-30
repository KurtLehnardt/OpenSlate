/**
 * What the screensaver's band says (docs/specs/today-screen.md 8): the next event and dinner, from the same reading as
 * the Today screen, with a clock of its own because that screen's stands still under the screensaver.
 */
import { useEffect, useRef } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import type { TodayBand } from '../lib/screensaver/settings'
import { dinnerPart, eventPart, type BandPart } from '../lib/screensaver/today-band'
import { addDaysTo } from '../lib/today/agenda'
import type { TodayClock } from '../lib/today/clock'
import { dinnerWords } from '../lib/today/dinner'
import { tileOn } from '../lib/today/settings'
import { useTimeFormat } from './useTimeFormat'
import { useAgenda, useNewTodayClock } from './useTodayAgenda'
import { useDinnerShown, usePlannedDinner } from './useTodayDinner'
import { useTodayTiles } from './useTodaySettings'

/** The clock runs while the caller is mounted, but not in the background. */
function useRunsInFront(clock: TodayClock): void {
  useEffect(() => {
    const update = (app: AppStateStatus) => clock.setRunning(app !== 'background')
    update(AppState.currentState)
    const subscription = AppState.addEventListener('change', update)
    return () => {
      subscription.remove()
      clock.setRunning(false)
    }
  }, [clock])
}

/** The parts to show, without those that have nothing to say; undefined for the moment until both are read. Mount it only while the band can show. */
export function useTodayBand(mode: Exclude<TodayBand, 'off'>): BandPart[] | undefined {
  const { formatHHmm: format } = useTimeFormat()
  const clock = useNewTodayClock()
  useRunsInFront(clock)
  const tiles = useTodayTiles(true)
  // Where the tile is off, Today lists dinner's event like any other, and so does the band.
  const shown = useDinnerShown(tiles !== undefined && tileOn(tiles, 'dinner'))
  const { today, content } = useAgenda(clock, shown?.leftOut, true)
  const { category, slot, read } = usePlannedDinner(shown ? today : '')

  // Undefined while it is read, however long that takes: "nothing" would give the band's room back to the clock, which
  // would then jump when the answer comes. A calendar that never answers is given up on (PROVIDER_TIMEOUT_MS).
  let event: BandPart | null | undefined
  if (tiles && (content.state === 'ready' || content.state === 'failed')) {
    event = content.state === 'ready' ? eventPart(content.agenda, { titles: mode === 'titles', unread: content.unread !== null, format }) : null
  }
  let dinner: BandPart | null | undefined
  if (slot) dinner = dinnerPart(category.name, dinnerWords(slot, category.name).titles[0]!)
  else if (tiles && (shown === null || read.answered || read.failed)) dinner = null

  // Both change together, and what was there stays for the moment in which one is read (at midnight), so nothing blinks.
  const last = useRef<{ day: string; parts: BandPart[] }>(undefined)
  if (event !== undefined && dinner !== undefined) last.current = { day: today, parts: [event, dinner].filter((part) => part !== null) }
  // But not after days in the background.
  const recent = last.current && (last.current.day === today || addDaysTo(last.current.day, 1) === today)
  return recent ? last.current!.parts : undefined
}
