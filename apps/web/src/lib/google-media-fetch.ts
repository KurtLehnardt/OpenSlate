/**
 * Downloads one image from Google's image servers on behalf of a member.
 *
 * Every URL goes through googleMediaUrl first. Redirects are not
 * followed, one deadline covers the answer and its body, and the body is read
 * as a stream that stops at a size limit.
 */
import 'server-only'
import { googleMediaUrl } from './url-validation'

/** The Storage limit for one file in supabase/config.toml (`file_size_limit`). */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024
/** For one picture: every attempt and the body together. */
export const MEDIA_TIMEOUT_MS = 30_000

/** Picture types the photo library stores, with the file extension of each. */
const IMPORT_IMAGE_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
  ['image/heic', 'heic'],
  ['image/heif', 'heif'],
])

export interface ImportImageType {
  contentType: string
  extension: string
}

/** The type to store a picture with, or null when the library does not store that type. */
export function importImageType(contentType: unknown): ImportImageType | null {
  if (typeof contentType !== 'string') return null
  const type = contentType.split(';')[0].trim().toLowerCase()
  const extension = IMPORT_IMAGE_TYPES.get(type)
  return extension ? { contentType: type, extension } : null
}

/** Reads a body up to `maxBytes`; null when it is larger. */
export async function readLimitedBody(
  res: Response,
  maxBytes: number = MAX_MEDIA_BYTES
): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(res)
    return null
  }
  if (!res.body) return new Uint8Array(0)

  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    parts.push(value)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

/** Releases the connection of an answer whose body is not read. */
export async function discardBody(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined)
}

/**
 * Requests an image URL with each token in turn and then without one, and
 * returns the first successful answer, or the last one. Null when googleMediaUrl
 * does not accept the URL; nothing is requested then. A redirect
 * comes back as a 3xx answer.
 */
export async function requestGoogleMedia(
  url: string,
  tokens: ReadonlyArray<string | null>,
  signal: AbortSignal
): Promise<Response | null> {
  const address = googleMediaUrl(url)
  if (!address) return null
  const request = (token?: string) =>
    fetch(address, {
      redirect: 'manual',
      signal,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })

  for (const token of tokens) {
    if (!token) continue
    const res = await request(token)
    if (res.ok) return res
    await discardBody(res)
  }
  // Some image URLs also answer without a token.
  return request()
}

export type GoogleImageDownload =
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; contentType: string; extension: string }
  /** Not requested. `host` is for the log: null when the text is not a URL. */
  | { ok: false; reason: 'address'; host: string | null }
  | { ok: false; reason: 'status' | 'type' | 'size'; status?: number }

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/** Downloads one picture to store. Rejects on a network error or at the deadline. */
export async function downloadGoogleImage(
  url: string,
  token: string | null,
  { maxBytes = MAX_MEDIA_BYTES, timeoutMs = MEDIA_TIMEOUT_MS }: { maxBytes?: number; timeoutMs?: number } = {}
): Promise<GoogleImageDownload> {
  const res = await requestGoogleMedia(url, [token], AbortSignal.timeout(timeoutMs))
  if (!res) return { ok: false, reason: 'address', host: hostOf(url) }
  if (!res.ok) {
    await discardBody(res)
    return { ok: false, reason: 'status', status: res.status }
  }
  const type = importImageType(res.headers.get('content-type'))
  if (!type) {
    await discardBody(res)
    return { ok: false, reason: 'type' }
  }
  const bytes = await readLimitedBody(res, maxBytes)
  if (!bytes) return { ok: false, reason: 'size' }
  return { ok: true, bytes, ...type }
}
