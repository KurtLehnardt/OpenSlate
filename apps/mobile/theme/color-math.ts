/**
 * Pure color math for the theme registry: oklch parsing/conversion (the web
 * app writes its tokens in oklch, React Native styles need sRGB hex), alpha
 * compositing, mixing and WCAG contrast. No React Native imports, so it runs
 * under vitest.
 */

export interface Rgba {
  /** 0-255 */
  r: number
  g: number
  b: number
  /** 0-1 */
  a: number
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

function encodeGamma(linear: number): number {
  const v = clamp01(linear)
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055
}

function decodeGamma(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
}

const OKLCH_RE = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?)\s*)?\)$/

/**
 * Parse the CSS `oklch(L C H)` / `oklch(L C H / A)` forms the web themes use.
 * Out-of-gamut colors are clamped per channel (browsers gamut-map instead; for
 * the few saturated web tokens the difference is a slightly duller red).
 */
export function oklchToRgba(input: string): Rgba {
  const m = OKLCH_RE.exec(input.trim())
  if (!m) throw new Error(`Unsupported oklch color: ${input}`)
  const L = Number(m[1])
  const C = Number(m[2])
  const h = (Number(m[3]) * Math.PI) / 180
  const alpha = m[4] === undefined ? 1 : m[5] === '%' ? Number(m[4]) / 100 : Number(m[4])

  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b
  const l = l_ ** 3
  const mm = m_ ** 3
  const s = s_ ** 3

  const r = 4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s
  const g = -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s
  const bl = -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s

  return {
    r: Math.round(encodeGamma(r) * 255),
    g: Math.round(encodeGamma(g) * 255),
    b: Math.round(encodeGamma(bl) * 255),
    a: clamp01(alpha),
  }
}

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0').toUpperCase()

export function rgbaToHex({ r, g, b }: Rgba): string {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`
}

export function hexToRgba(hex: string): Rgba {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) throw new Error(`Expected #RRGGBB, got ${hex}`)
  const n = parseInt(m[1], 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
}

/** `fg` drawn over an opaque `bg`, as opaque #RRGGBB. */
export function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  }
}

/** Linear-in-sRGB-channels blend: `t` = 0 gives `a`, 1 gives `b`. Both #RRGGBB. */
export function mixHex(a: string, b: string, t: number): string {
  const x = hexToRgba(a)
  const y = hexToRgba(b)
  const k = clamp01(t)
  return rgbaToHex({
    r: x.r + (y.r - x.r) * k,
    g: x.g + (y.g - x.g) * k,
    b: x.b + (y.b - x.b) * k,
    a: 1,
  })
}

/** WCAG 2.x relative luminance of an #RRGGBB color. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgba(hex)
  return 0.2126 * decodeGamma(r / 255) + 0.7152 * decodeGamma(g / 255) + 0.0722 * decodeGamma(b / 255)
}

/** WCAG 2.x contrast ratio, 1 to 21. Order of arguments does not matter. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

/** Near-black ink (dark enough that white-or-ink always reaches 4.5:1 on any fill) used for text on light fills, and white for text on dark ones. */
export const INK_DARK = '#050505'
export const INK_LIGHT = '#FFFFFF'

/**
 * The readable text color (white or near-black) for text drawn on `bg`.
 * Use it for fills that are data rather than theme (member colors, reward
 * colors), where no fixed token can know the background.
 */
export function readableOn(bg: string, light: string = INK_LIGHT, dark: string = INK_DARK): string {
  return contrastRatio(light, bg) >= contrastRatio(dark, bg) ? light : dark
}

/**
 * Same as `readableOn` but for a color the user stored, which may be missing or
 * malformed. Anything that is not #RRGGBB falls back to `fallback`.
 */
export function readableOnLoose(bg: string | null | undefined, fallback: string = INK_LIGHT): string {
  return typeof bg === 'string' && /^#[0-9a-f]{6}$/i.test(bg.trim()) ? readableOn(bg.trim()) : fallback
}

/** `#RRGGBB` with an alpha, as an rgba() string React Native accepts. */
export function withAlpha(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgba(hex)
  return `rgba(${r},${g},${b},${clamp01(alpha)})`
}

/**
 * Nudge `fg` toward black (`'darken'`) or white (`'lighten'`) until it reaches
 * `min` contrast against every color in `against`. Returns `fg` untouched when
 * it already passes, so themes that are already readable keep their exact color.
 */
export function ensureContrast(
  fg: string,
  against: readonly string[],
  min: number,
  direction: 'darken' | 'lighten',
): string {
  const target = direction === 'darken' ? '#000000' : '#FFFFFF'
  const ok = (c: string) => against.every((bg) => contrastRatio(c, bg) >= min)
  if (ok(fg)) return fg
  for (let step = 1; step <= 100; step++) {
    const candidate = mixHex(fg, target, step / 100)
    if (ok(candidate)) return candidate
  }
  return target
}
