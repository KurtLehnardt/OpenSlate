/**
 * Pure helpers for Settings > About > Report an issue.
 *
 * The app opens the repository's GitHub new-issue form with the report
 * prefilled. It holds no GitHub token and makes no API call: the user signs in
 * on github.com and submits there.
 *
 * Privacy rule: the diagnostics block is built from a fixed whitelist of
 * fields (see DiagnosticsInput). Anything else passed in is dropped, and each
 * whitelisted value is reduced to a short, plain token. No household, member,
 * event, task, recipe or list data and no key or token can reach it.
 */
import { GITHUB_NEW_ISSUE_URL } from './constants'

/** Soft ceiling for the final URL. GitHub and browsers accept more; this stays safe. */
export const MAX_ISSUE_URL_LENGTH = 6000

/** Ceiling for the issue title, in characters. */
export const MAX_TITLE_LENGTH = 200

/** The label GitHub applies to reports from the app. */
export const FEEDBACK_LABEL = 'feedback'

/** Optional features. Only booleans and a short provider name are read. */
export interface DiagnosticsFeatures {
  ai?: boolean
  calendarSync?: boolean
  /** Name of the grocery provider, if one is on (for example "kroger"). */
  groceryProvider?: string | null
}

/** The only fields buildDiagnostics reads. Everything else is ignored. */
export interface DiagnosticsInput {
  appVersion?: string | null
  build?: string | number | null
  /** 'ios' | 'android' */
  os?: string | null
  osVersion?: string | number | null
  deviceModel?: string | null
  schemaVersion?: number | null
  theme?: string | null
  features?: DiagnosticsFeatures | null
}

const MAX_VALUE_LENGTH = 40
const UNKNOWN = 'unknown'

/**
 * Reduce a value to a short plain token: letters, digits and . _ + - ( ) /
 * and spaces. Drops "@", newlines and other markup so a stray address or
 * multi-line string cannot ride along in a whitelisted field.
 */
function token(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return UNKNOWN
  const cleaned = String(value)
    .replace(/[^A-Za-z0-9._+\-()/ ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_VALUE_LENGTH)
  return cleaned === '' ? UNKNOWN : cleaned
}

function onOff(value: unknown): string {
  return value === true ? 'on' : 'off'
}

function osLabel(os: unknown): string {
  if (os === 'ios') return 'iOS/iPadOS'
  if (os === 'android') return 'Android'
  return 'OS'
}

/** Short plain-text diagnostics block. Whitelisted fields only. */
export function buildDiagnostics(input: DiagnosticsInput = {}): string {
  const features: DiagnosticsFeatures =
    input.features && typeof input.features === 'object' ? input.features : {}
  const grocery =
    typeof features.groceryProvider === 'string' && features.groceryProvider.trim() !== ''
      ? token(features.groceryProvider)
      : 'off'
  const schema =
    typeof input.schemaVersion === 'number' && Number.isFinite(input.schemaVersion)
      ? String(Math.trunc(input.schemaVersion))
      : UNKNOWN
  const build = input.build === undefined || input.build === null || input.build === '' ? null : token(input.build)

  return [
    `App: ${token(input.appVersion)}${build ? ` (build ${build})` : ''}`,
    `${osLabel(input.os)}: ${token(input.osVersion)}`,
    `Device: ${token(input.deviceModel)}`,
    `Database schema: ${schema}`,
    `Theme: ${token(input.theme)}`,
    `Features: AI ${onOff(features.ai)}, calendar sync ${onOff(features.calendarSync)}, grocery ${grocery}`,
  ].join('\n')
}

export interface IssueBodyInput {
  happened?: string
  expected?: string
  steps?: string
  /** The (user-editable) diagnostics text. Goes last so truncation cuts it first. */
  diagnostics?: string
}

/** The markdown issue body: the template sections, then diagnostics. */
export function buildIssueBody(input: IssueBodyInput): string {
  const part = (heading: string, text: string | undefined) =>
    `### ${heading}\n${(text ?? '').trim()}\n`
  return [
    part('What happened', input.happened),
    part('What I expected', input.expected),
    part('Steps', input.steps),
    `### Diagnostics\n\`\`\`\n${(input.diagnostics ?? '').trim()}\n\`\`\`\n`,
  ].join('\n')
}

export interface IssueUrlInput {
  title: string
  body: string
  /** Default: ['feedback']. */
  labels?: readonly string[]
}

function toCodePoints(text: string): string[] {
  return Array.from(text)
}

/** Remove lone surrogates, which encodeURIComponent rejects. */
function wellFormed(text: string): string {
  return toCodePoints(text)
    .filter((c) => c.length > 1 || c < '\ud800' || c > '\udfff')
    .join('')
}

function url(title: string, body: string, labels: readonly string[]): string {
  const query = [
    `title=${encodeURIComponent(title)}`,
    `body=${encodeURIComponent(body)}`,
    `labels=${encodeURIComponent(labels.join(','))}`,
  ].join('&')
  return `${GITHUB_NEW_ISSUE_URL}?${query}`
}

/**
 * The prefilled new-issue URL. The body is cut from the end (where the
 * diagnostics block sits) until the whole URL fits MAX_ISSUE_URL_LENGTH. Cuts
 * fall on code points of the raw text and the text is encoded afterwards, so
 * a percent escape is never split.
 */
export function buildIssueUrl({ title, body, labels }: IssueUrlInput): string {
  const cleanLabels = (labels && labels.length > 0 ? labels : [FEEDBACK_LABEL]).map((l) =>
    l.replace(/,/g, ' ').trim(),
  )
  const cleanTitle = toCodePoints(wellFormed(title).replace(/\s+/g, ' ').trim())
    .slice(0, MAX_TITLE_LENGTH)
    .join('')
  const points = toCodePoints(wellFormed(body))

  const full = url(cleanTitle, points.join(''), cleanLabels)
  if (full.length <= MAX_ISSUE_URL_LENGTH) return full

  const ELLIPSIS = '\n...'
  const fits = (n: number) =>
    url(cleanTitle, points.slice(0, n).join('').trimEnd() + ELLIPSIS, cleanLabels).length <=
    MAX_ISSUE_URL_LENGTH
  let lo = 0
  let hi = points.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return url(cleanTitle, points.slice(0, lo).join('').trimEnd() + ELLIPSIS, cleanLabels)
}

/** Plain-text report for Share. No GitHub formatting needed. */
export function buildShareText(title: string, body: string): string {
  const t = title.trim()
  return t === '' ? body : `${t}\n\n${body}`
}
