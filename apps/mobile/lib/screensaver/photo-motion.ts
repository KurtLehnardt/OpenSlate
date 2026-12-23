/**
 * Photo motion for the slideshow: a slow zoom, or Ken Burns (a slow pan with a
 * zoom). Pure numbers, so every rule is tested and the view only reads them.
 *
 * A photo layer is drawn as one animated transform: scale and translate, both
 * driven by ONE native animation per photo (progress 0 to 1, see
 * components/display/SlideshowLayers.tsx). This file decides the two end poses
 * of that animation.
 *
 * "Never reveal empty edges". The content that must stay covered is a
 * rectangle centred in the layer: with the photo shown cover (what the
 * slideshow uses) it is the whole layer; with contain it is the fitted photo,
 * and zooming starts from that fitted size (the bars stay where they are). A
 * layer scaled by s about its centre and then moved by (x, y) still covers that
 * rectangle when |x| <= (s - 1) * width / 2 and |y| <= (s - 1) * height / 2.
 * Scale and offset change linearly between the two poses, and that bound is
 * linear in s, so it holds for the whole run when it holds at both ends.
 * At scale 1 the bound is zero, so a pose at scale 1 never has an offset.
 */
import type { PhotoMotion, PhotoTransition } from './settings'
import { CROSSFADE_MS } from './motion'

export interface Size {
  width: number
  height: number
}

/** Where the layer is at one moment: scale about its centre, then moved by (x, y) points. */
export interface MotionPose {
  scale: number
  x: number
  y: number
}

export interface MotionPath {
  from: MotionPose
  to: MotionPose
}

/** Slow zoom: from the photo as shown to this scale, about the centre. */
export const SLOW_ZOOM_SCALE = 1.08

/** Ken Burns: the largest scale, at the zoomed end of the run. */
export const KEN_BURNS_SCALE = 1.15

/** Ken Burns: how much of the pan the zoom leaves room for is used. Under 1, so there is always a margin. */
export const KEN_BURNS_PAN_USE = 0.8

const REST: MotionPose = { scale: 1, x: 0, y: 0 }

/** A path that stays at the photo as shown: for a layer that must hold still but keeps its Animated transform. */
export const REST_PATH: MotionPath = { from: REST, to: REST }

/** The motion that actually plays: none with Reduce Motion, whatever was chosen. */
export function effectivePhotoMotion(motion: PhotoMotion, reduceMotion: boolean): PhotoMotion {
  return reduceMotion ? 'none' : motion
}

/** The length of the change between two photos: nothing for a cut, and with Reduce Motion every change is a cut. */
export function transitionMs(transition: PhotoTransition, reduceMotion: boolean): number {
  return transition === 'cut' || reduceMotion ? 0 : CROSSFADE_MS
}

/**
 * How long one photo's motion runs: its own interval plus the change into it
 * (it starts moving as it fades in) so it is still moving while the next photo
 * fades in over it, and never stops short.
 */
export function motionDurationMs(intervalMs: number, fadeMs: number): number {
  return Math.max(1, Math.round(intervalMs + fadeMs))
}

/** The most the layer may move on each axis at this scale and still cover `content`. */
export function maxOffset(scale: number, content: Size): { x: number; y: number } {
  const grow = Math.max(0, scale - 1) / 2
  return { x: grow * content.width, y: grow * content.height }
}

/** The pose keeps `content` fully covered (a tiny tolerance for rounding). */
export function covers(pose: MotionPose, content: Size): boolean {
  const max = maxOffset(pose.scale, content)
  return pose.scale >= 1 && Math.abs(pose.x) <= max.x + 1e-9 && Math.abs(pose.y) <= max.y + 1e-9
}

/** The photo as a contain fit draws it in `layer`: the largest rectangle of the photo's shape (width over height) that fits. */
export function containedSize(layer: Size, aspect: number): Size {
  if (!(aspect > 0) || layer.width <= 0 || layer.height <= 0) return { width: layer.width, height: layer.height }
  return layer.width / layer.height > aspect
    ? { width: layer.height * aspect, height: layer.height }
    : { width: layer.width, height: layer.width / aspect }
}

/** A 32-bit hash of a string (FNV-1a): the same photo id always gives the same number. */
export function hashId(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** The eight directions of a pan, each axis -1, 0 or 1 (the centre is not one: it would be a plain zoom). */
export const PAN_DIRECTIONS: readonly { x: -1 | 0 | 1; y: -1 | 0 | 1 }[] = [
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: -1 },
  { x: 0, y: 1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: 1, y: 1 },
]

/** What a photo's Ken Burns does, chosen from its id alone: zoom in or out, and which way it drifts. */
export function kenBurnsChoice(id: string): { zoomIn: boolean; direction: { x: -1 | 0 | 1; y: -1 | 0 | 1 } } {
  const h = hashId(id)
  return { direction: PAN_DIRECTIONS[h % PAN_DIRECTIONS.length], zoomIn: ((h >>> 3) & 1) === 0 }
}

/**
 * The two poses of a photo's motion, or null for none. `content` is the
 * rectangle that must stay covered (see the top of this file).
 *
 * Slow zoom is 1.0 to 1.08 about the centre. Ken Burns goes between 1.0 and
 * 1.15 with a drift in the photo's own direction; the drift is only ever a
 * share (KEN_BURNS_PAN_USE) of what the zoom leaves room for, and it is zero
 * at scale 1, so no edge shows at any moment.
 */
export function motionPath(motion: PhotoMotion, id: string, content: Size): MotionPath | null {
  if (motion === 'slow-zoom') return { from: REST, to: { scale: SLOW_ZOOM_SCALE, x: 0, y: 0 } }
  if (motion !== 'ken-burns') return null
  const { zoomIn, direction } = kenBurnsChoice(id)
  const room = maxOffset(KEN_BURNS_SCALE, content)
  const far: MotionPose = {
    scale: KEN_BURNS_SCALE,
    x: direction.x * room.x * KEN_BURNS_PAN_USE,
    y: direction.y * room.y * KEN_BURNS_PAN_USE,
  }
  return zoomIn ? { from: REST, to: far } : { from: far, to: REST }
}
