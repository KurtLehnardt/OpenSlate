/** What a tile of the Today screen is. The list of tiles is in TodayTiles.tsx. */
import type { ComponentType } from 'react'
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import type { TodayClock } from '../../lib/today/clock'
import type { TodayMetrics } from '../../lib/today/layout'
import type { TileName } from '../../lib/today/settings'

export interface TileProps {
  /** The household's day, 'YYYY-MM-DD'. */
  today: string
  metrics: TodayMetrics
  /** The width of the tile. */
  width: number
  /** The screen's one clock, for a tile that changes with the time of day. */
  clock: TodayClock
}

export interface ShownTile {
  /** Events that the tile shows itself, which the agenda therefore leaves out. Keep it stable between renders. */
  leftOut?: (event: CalendarEventData) => boolean
}

export interface TodayTile {
  name: TileName
  /** The label of its switch in Settings. */
  label: string
  /** Where it stands when there are two columns below the agenda. */
  column: 'left' | 'right'
  /**
   * Whether there is a tile to show: null when there is not. A hook, called on every render for every tile, also with
   * the tile switched off (`on` false), and then it must read nothing.
   */
  useTile: (on: boolean, clock: TodayClock) => ShownTile | null
  Tile: ComponentType<TileProps>
}
