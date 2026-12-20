/** A chosen place: the name the user saw and coordinates rounded to 2 decimals. Nothing else about it is kept. */
export interface Place {
  name: string
  lat: number
  lon: number
}

/** Coordinates to 2 decimals (about 1 km), never minus zero. */
export function roundCoord(n: number): number {
  const r = Math.round(n * 100) / 100
  return r === 0 ? 0 : r
}
