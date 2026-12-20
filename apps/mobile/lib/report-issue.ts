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

/**
 * Labels that exist in the repository. GitHub applies prefilled labels only
 * when the submitter has triage access, so reports from other users may still
 * arrive unlabelled; .github/ISSUE_TEMPLATE/app-feedback.md applies the same
 * labels for issues filed from github.com.
 */
export const ISSUE_LABELS: readonly string[] = ['mobile', 'ui-feedback']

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
  /** Default: ISSUE_LABELS. */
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

const DIAGNOSTICS_RE = /^([\s\S]*)### Diagnostics\n```\n([\s\S]*?)\n```\n?\s*$/

function assemble(head: string, inner: string, headCut: boolean): string {
  return `${head}${headCut ? '...\n\n' : ''}### Diagnostics\n\`\`\`\n${inner}\n\`\`\`\n`
}

/** Largest n in [0, max] for which fits(n) holds (fits is monotone; fits(0) assumed). */
function largest(max: number, fits: (n: number) => boolean): number {
  let lo = 0
  let hi = max
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * The prefilled new-issue URL, at most MAX_ISSUE_URL_LENGTH characters.
 *
 * When too long, a body built by buildIssueBody is cut in this order: the
 * diagnostics lines from the end (the first line, version and OS, is kept),
 * then the user's text from its end, then the first diagnostics line itself.
 * The closing code fence is always kept. Any other body is cut from the end.
 * Cuts fall on code points of the raw text and encoding happens afterwards,
 * so a percent escape is never split.
 */
export function buildIssueUrl({ title, body, labels }: IssueUrlInput): string {
  const cleanLabels = (labels && labels.length > 0 ? labels : ISSUE_LABELS).map((l) =>
    l.replace(/,/g, ' ').trim(),
  )
  const cleanTitle = toCodePoints(wellFormed(title).replace(/\s+/g, ' ').trim())
    .slice(0, MAX_TITLE_LENGTH)
    .join('')
  const text = wellFormed(body)
  const make = (b: string) => url(cleanTitle, b, cleanLabels)
  const ok = (b: string) => make(b).length <= MAX_ISSUE_URL_LENGTH

  if (ok(text)) return make(text)

  const parsed = DIAGNOSTICS_RE.exec(text)
  if (parsed) {
    const head = parsed[1]
    const lines = parsed[2].split('\n')
    // 1. Drop diagnostics lines from the end, keeping the first.
    for (let k = lines.length - 1; k >= 1; k--) {
      const cand = assemble(head, lines.slice(0, k).join('\n'), false)
      if (ok(cand)) return make(cand)
    }
    // 2. Cut the user's text, keeping the first diagnostics line.
    const first = lines[0]
    const headPts = toCodePoints(head)
    const withHead = (n: number) => assemble(headPts.slice(0, n).join('').trimEnd() + '\n', first, true)
    if (ok(withHead(0))) return make(withHead(largest(headPts.length, (n) => ok(withHead(n)))))
    // 3. Cut the first diagnostics line itself.
    const firstPts = toCodePoints(first)
    const withFirst = (n: number) => assemble('', firstPts.slice(0, n).join('').trimEnd(), false)
    return make(withFirst(largest(firstPts.length, (n) => ok(withFirst(n)))))
  }

  const points = toCodePoints(text)
  const plain = (n: number) => points.slice(0, n).join('').trimEnd() + '\n...'
  return make(plain(largest(points.length, (n) => ok(plain(n)))))
}

/** Plain-text report for Share. No GitHub formatting needed. */
export function buildShareText(title: string, body: string): string {
  const t = title.trim()
  return t === '' ? body : `${t}\n\n${body}`
}
