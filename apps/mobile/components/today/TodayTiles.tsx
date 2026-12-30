/**
 * The tiles beside or below the agenda (docs/specs/today-screen.md 3.3). A new tile is one file and one line in
 * TODAY_TILES: its switch in Settings, its place and its column below the agenda follow from it.
 */
import React, { memo, useMemo, useState } from 'react'
import { View } from 'react-native'
import type { TodayClock } from '../../lib/today/clock'
import { tileOn, type TodayTileSettings } from '../../lib/today/settings'
import { createSettle } from '../../lib/today/settle'
import { PartBoundary } from '../PartBoundary'
import { choresTile } from './ChoresTile'
import { dinnerTile } from './DinnerTile'
import { groceriesTile } from './GroceriesTile'
import { countdownTile } from './CountdownTile'
import type { ShownTile, TileProps, TodayTile } from './tile'
import { TileFailed } from './TileCard'
import { TodayRetry } from './TodayRetry'

/** In the order of the spec, which is the order on screen and for VoiceOver: dinner, chores, groceries, countdowns. */
export const TODAY_TILES: readonly TodayTile[] = [
  dinnerTile,
  choresTile,
  groceriesTile,
  countdownTile,
]

/** The tiles to draw, and the events that they show and the agenda leaves out. */
export function useShownTiles(settings: TodayTileSettings, clock: TodayClock): { tiles: readonly TodayTile[]; leftOut?: ShownTile['leftOut'] } {
  // A constant list, so these are the same hooks in the same order on every render.
  const states = TODAY_TILES.map((tile) => tile.useTile(tileOn(settings, tile.name), clock))
  const names = TODAY_TILES.filter((_, i) => states[i]).map((t) => t.name).join()
  const tiles = useMemo(() => TODAY_TILES.filter((t) => names.split(',').includes(t.name)), [names])
  return { tiles, leftOut: states.find((s) => s?.leftOut)?.leftOut }
}

/**
 * One column; below the agenda in the medium form two plain ones, when both have a tile. `width` is the room they
 * stand in. Drawn again only when the tiles, the day or the layout change: each tile follows its own data.
 */
export const TodayTiles = memo(function TodayTiles({ tiles, clock, today, metrics, width }: TileProps & { tiles: readonly TodayTile[] }) {
  // A tile that grows or shrinks puts another control under the finger (lib/today/settle.ts).
  const [{ laidOut, settling }] = useState(createSettle)
  const gap = metrics.tileGap
  const left = tiles.filter((t) => t.column === 'left')
  const right = tiles.filter((t) => t.column === 'right')
  const two = metrics.form === 'medium' && left.length > 0 && right.length > 0
  const tileWidth = two ? (width - gap) / 2 : width
  // The view around a tile has no style: it only says where the tile is.
  const stack = (some: readonly TodayTile[]) =>
    some.map(({ name, label, Tile }) => (
      <View key={name} onLayout={(e) => laidOut(name, e.nativeEvent.layout)}>
        <PartBoundary scope={`today-${name}`} Watch={TodayRetry} fallback={<TileFailed metrics={metrics} what={label} />}>
          <Tile clock={clock} today={today} metrics={metrics} width={tileWidth} />
        </PartBoundary>
      </View>
    ))
  if (!two) {
    return (
      <View testID="today-tiles" style={{ gap }} onStartShouldSetResponderCapture={settling}>
        {stack(tiles)}
      </View>
    )
  }
  return (
    <View testID="today-tiles" style={{ flexDirection: 'row', alignItems: 'flex-start', gap }} onStartShouldSetResponderCapture={settling}>
      <View style={{ flex: 1, gap }}>{stack(left)}</View>
      <View style={{ flex: 1, gap }}>{stack(right)}</View>
    </View>
  )
})
