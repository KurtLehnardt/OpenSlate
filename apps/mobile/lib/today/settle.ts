/**
 * For a moment after a tile moved or changed its height, a tap meant what stood there before (docs/specs/today-screen.md
 * 4). The dinner tile grows with a suggestion and shrinks after "Plan it", so that a chore row or "Plan it" comes to lie
 * under a finger that aimed at something else. React Native picks the target when the finger comes down, so the tiles
 * take no new touch for that moment. Pure but for the clock.
 */
export const MOVED_MS = 500

export interface Frame {
  x: number
  y: number
  width: number
  height: number
}

/** Less than a point is rounding, not a move. */
const moved = (a: Frame, b: Frame) =>
  Math.abs(a.x - b.x) >= 1 || Math.abs(a.y - b.y) >= 1 || Math.abs(a.width - b.width) >= 1 || Math.abs(a.height - b.height) >= 1

export function createSettle(now: () => number = () => performance.now()) {
  const frames = new Map<string, Frame>()
  let movedAt = -Infinity
  return {
    /** The onLayout of a tile. A report of the frame that it has already starts nothing. */
    laidOut(tile: string, { x, y, width, height }: Frame): void {
      const was = frames.get(tile)
      const is = { x, y, width, height }
      if (was && !moved(was, is)) return
      frames.set(tile, is)
      movedAt = now()
    },
    /** Whether the tiles take no touch now. */
    settling: (): boolean => now() - movedAt < MOVED_MS,
  }
}
