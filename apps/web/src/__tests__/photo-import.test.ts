import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Cloud photo imports and the thumbnail route. No network: `fetch` is a stub
 * that records each request, and Supabase is an in-memory fake.
 */

interface Upload {
  path: string
  blob: Blob
  contentType: string
}

let uploads: Upload[] = []
let inserted: Record<string, unknown>[] = []
let uploadError: { message: string } | null = null
let photosToken: string | null = 'photos-token'
let driveToken: string | null = 'drive-token'

const member = { id: 'mem-1', role: 'admin', household_id: 'house-1' }

function membersTable() {
  const query = {
    select: () => query,
    eq: () => query,
    limit: () => query,
    single: async () => ({ data: member, error: null }),
  }
  return query
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) =>
      table === 'members'
        ? membersTable()
        : {
            insert: async (row: Record<string, unknown>) => {
              inserted.push(row)
              return { error: null }
            },
          },
    storage: {
      from: () => ({
        upload: async (path: string, blob: Blob, options: { contentType: string }) => {
          if (uploadError) return { error: uploadError }
          uploads.push({ path, blob, contentType: options.contentType })
          return { error: null }
        },
      }),
    },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/entitlements', () => ({
  getEntitlement: async () => ({ effectiveTier: 'pro' }),
  photoQuota: () => ({ unlimited: true }),
  checkPhotoCount: vi.fn(),
  checkUploadSize: vi.fn(),
}))
vi.mock('@/lib/google-photos', () => ({ getActivePhotosToken: async () => photosToken }))
vi.mock('@/lib/google-drive', () => ({ getActiveDriveToken: async () => driveToken }))

import { NextRequest } from 'next/server'
import { importFromGoogleDrive, importFromGooglePhotos } from '@/app/(dashboard)/photos/actions'
import { POST as calendarWebhook } from '@/app/api/calendar-sync/google/webhook/route'
import { GET as getThumbnail } from '@/app/api/import/google-docs/thumbnail/route'
import { MAX_MEDIA_BYTES, downloadGoogleImage, readLimitedBody } from '@/lib/google-media-fetch'

const BASE_URL = 'https://lh3.googleusercontent.com/ppa/abc'
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
let errorLog: ReturnType<typeof vi.spyOn>

const picture = (type = 'image/jpeg', body: BodyInit = 'picture') =>
  new Response(body, { headers: { 'content-type': type } })
const authOf = (init?: RequestInit) => new Headers(init?.headers).get('authorization')
const photo = (over: Partial<{ id: string; baseUrl: string; filename: string; mimeType: string }> = {}) => ({
  id: 'photo-1',
  baseUrl: BASE_URL,
  filename: 'a.jpg',
  mimeType: 'image/jpeg',
  ...over,
})
const importPhotos = (...items: ReturnType<typeof photo>[]) => importFromGooglePhotos('house-1', 'mem-1', items)

beforeEach(() => {
  uploads = []
  inserted = []
  uploadError = null
  photosToken = 'photos-token'
  driveToken = 'drive-token'
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('importFromGooglePhotos', () => {
  it('downloads the original with the token and stores it', async () => {
    fetchMock.mockResolvedValue(picture())
    expect(await importPhotos(photo())).toEqual({ imported: 1 })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE_URL}=d`)
    expect(authOf(init)).toBe('Bearer photos-token')
    expect(init?.redirect).toBe('manual')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(uploads).toHaveLength(1)
    expect(uploads[0].path).toMatch(/^media\/house-1\/[0-9a-f-]{36}\.jpg$/)
    expect(await uploads[0].blob.text()).toBe('picture')
    expect(inserted[0]).toMatchObject({ household_id: 'house-1', file_size_bytes: 7, uploaded_by: 'mem-1' })
  })

  it.each([
    'http://lh3.googleusercontent.com/a',
    'https://other.googleusercontent.com/a',
    'https://example.com/a',
    'https://localhost/a',
    'http://127.0.0.1:3000/a',
    'not a link',
  ])('requests and stores nothing for %s, and goes on with the next photo', async (baseUrl) => {
    fetchMock.mockImplementation(async () => picture())
    expect(await importPhotos(photo({ baseUrl }), photo({ id: 'photo-2' }))).toEqual({ imported: 1 })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`${BASE_URL}=d`])
    expect(uploads).toHaveLength(1)
  })

  it('tries once more without the token', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 403 })).mockResolvedValueOnce(picture())
    expect(await importPhotos(photo())).toEqual({ imported: 1 })
    expect(fetchMock.mock.calls.map(([, init]) => authOf(init))).toEqual(['Bearer photos-token', null])
    expect(fetchMock.mock.calls[1][1]?.redirect).toBe('manual')
  })

  it('does not follow a redirect', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: 'https://example.com/a' } })
    )
    expect(await importPhotos(photo())).toEqual({ imported: 0 })
    expect(fetchMock.mock.calls.every(([url]) => url === `${BASE_URL}=d`)).toBe(true)
    expect(uploads).toEqual([])
  })

  it.each(['text/html', 'image/svg+xml', 'application/json', ''])('does not store content type %j', async (type) => {
    fetchMock.mockResolvedValue(new Response(new Blob(['x']), { headers: type ? { 'content-type': type } : {} }))
    expect(await importPhotos(photo())).toEqual({ imported: 0 })
    expect(uploads).toEqual([])
  })

  it('stores the type Google answered with, not the one in the request', async () => {
    fetchMock.mockResolvedValue(picture('image/PNG; charset=binary'))
    await importPhotos(photo({ mimeType: 'text/html' }))
    expect(uploads[0].contentType).toBe('image/png')
    expect(uploads[0].blob.type).toBe('image/png')
    expect(uploads[0].path).toMatch(/\.png$/)
  })

  it('does not store a picture over the size limit', async () => {
    fetchMock.mockResolvedValue(
      new Response('x', { headers: { 'content-type': 'image/jpeg', 'content-length': String(MAX_MEDIA_BYTES + 1) } })
    )
    expect(await importPhotos(photo())).toEqual({ imported: 0 })
    expect(uploads).toEqual([])
  })
})

describe('downloadGoogleImage limits', () => {
  it('stops reading a body that grows past the limit without a declared length', async () => {
    let chunks = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks++
        controller.enqueue(new Uint8Array(1000))
      },
    })
    fetchMock.mockResolvedValue(picture('image/jpeg', body))
    expect(await downloadGoogleImage(`${BASE_URL}=d`, null, { maxBytes: 5000 })).toEqual({ ok: false, reason: 'size' })
    expect(chunks).toBeLessThan(10)
  })

  it('accepts a body of exactly the limit', async () => {
    expect(await readLimitedBody(new Response('12345'), 5)).toHaveLength(5)
    expect(await readLimitedBody(new Response('123456'), 5)).toBeNull()
  })

  it('gives up at the deadline', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
    )
    await expect(downloadGoogleImage(`${BASE_URL}=d`, null, { timeoutMs: 20 })).rejects.toMatchObject({
      name: 'TimeoutError',
    })
  })
})

describe('importFromGoogleDrive', () => {
  const answer = (mimeType: string, file: () => Response) =>
    fetchMock.mockImplementation(async (url) =>
      url.includes('alt=media') ? file() : Response.json({ name: 'a', mimeType })
    )

  it('stores a picture with its type', async () => {
    answer('image/heic', () => picture('image/heic'))
    expect(await importFromGoogleDrive('house-1', 'mem-1', ['file_1-A'])).toEqual({ imported: 1 })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://www.googleapis.com/drive/v3/files/file_1-A?fields=name,mimeType,size',
      'https://www.googleapis.com/drive/v3/files/file_1-A?alt=media',
    ])
    expect(fetchMock.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true)
    expect(uploads[0]).toMatchObject({ contentType: 'image/heic', path: expect.stringMatching(/\.heic$/) })
  })

  it('keeps a file id inside its place in the address', async () => {
    answer('image/png', () => picture('image/png'))
    await importFromGoogleDrive('house-1', 'mem-1', ['a/../b?c#d'])
    for (const [url] of fetchMock.mock.calls) {
      expect(new URL(url).pathname).toBe('/drive/v3/files/a%2F..%2Fb%3Fc%23d')
    }
  })

  it.each(['text/html', 'image/svg+xml', undefined])('does not store a file of type %s', async (type) => {
    answer(type as string, () => picture())
    expect(await importFromGoogleDrive('house-1', 'mem-1', ['f'])).toEqual({ imported: 0 })
    expect(uploads).toEqual([])
  })

  it('does not store a file over the size limit', async () => {
    answer('image/png', () => new Response('x', { headers: { 'content-length': String(MAX_MEDIA_BYTES + 1) } }))
    expect(await importFromGoogleDrive('house-1', 'mem-1', ['f'])).toEqual({ imported: 0 })
    expect(uploads).toEqual([])
  })
})

describe('log lines', () => {
  const id = 'a\nb %s %o'
  const quoted = JSON.stringify(id)

  /** The one logged call: a fixed format string, then the id as quoted JSON. */
  function expectLogged(format: string) {
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(errorLog.mock.calls[0].slice(0, 2)).toEqual([format, quoted])
  }

  it('Drive import', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    await importFromGoogleDrive('house-1', 'mem-1', [id])
    expectLogged('Failed to import Drive file %s:')
  })

  it('Google Photos download', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 404 }))
    await importPhotos(photo({ id }))
    expectLogged('Failed to download Google Photos item %s: %s')
  })

  it.each([
    ['https://example.com/secret', '"example.com"'],
    ['a\nb', 'null'],
  ])('Google Photos address not accepted: names the host only (%j)', async (baseUrl, host) => {
    await importPhotos(photo({ id, baseUrl }))
    expect(errorLog.mock.calls).toEqual([['Google Photos item %s: address not accepted, host %s', quoted, host]])
  })

  it('Google Photos upload', async () => {
    fetchMock.mockResolvedValue(picture())
    uploadError = { message: 'full' }
    await importPhotos(photo({ id }))
    expectLogged('Failed to upload Google Photos item %s:')
  })

  it('Google Photos import', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    await importPhotos(photo({ id }))
    expectLogged('Failed to import Google Photos item %s:')
  })

  it('calendar webhook', async () => {
    const warn = vi.mocked(console.warn)
    const headers = { 'x-goog-channel-id': 'a %s', 'x-goog-resource-id': 'r', 'x-goog-channel-token': 'no' }
    await calendarWebhook(new NextRequest('https://app.example/', { method: 'POST', headers }))
    expect(warn.mock.calls).toEqual([['Webhook token mismatch for channel %s', '"a %s"']])
  })
})

describe('thumbnail route', () => {
  const get = (url: string) =>
    getThumbnail(
      new NextRequest(`https://app.example/api/import/google-docs/thumbnail?url=${encodeURIComponent(url)}`)
    )

  it('relays a picture from a Google image server, Drive token first', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 401 })).mockResolvedValueOnce(picture('image/webp'))
    const res = await get(`${BASE_URL}=w200`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(await res.text()).toBe('picture')
    expect(fetchMock.mock.calls.map(([, init]) => authOf(init))).toEqual(['Bearer drive-token', 'Bearer photos-token'])
    expect(fetchMock.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true)
  })

  it.each(['https://other.googleusercontent.com/x', 'https://storage.googleapis.com/b/x'])(
    'requests nothing for %s',
    async (url) => {
      expect((await get(url)).status).toBe(400)
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

  it('does not relay a redirect or a picture over the size limit', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: 'https://example.com/' } })
    )
    expect((await get(BASE_URL)).status).toBe(502)
    fetchMock.mockImplementation(
      async () => new Response('x', { headers: { 'content-length': String(MAX_MEDIA_BYTES + 1) } })
    )
    expect((await get(BASE_URL)).status).toBe(502)
  })
})
