import { describe, expect, it } from 'vitest'
import { GITHUB_NEW_ISSUE_URL, GITHUB_REPO_URL } from './constants'
import {
  ISSUE_LABELS,
  MAX_ISSUE_URL_LENGTH,
  buildDiagnostics,
  buildIssueBody,
  buildIssueUrl,
  buildShareText,
  type DiagnosticsInput,
} from './report-issue'

const GOOD: DiagnosticsInput = {
  appVersion: '1.2.3',
  build: '45',
  os: 'ios',
  osVersion: '26.1',
  deviceModel: 'iPad Pro 13-inch',
  schemaVersion: 3,
  theme: 'dark',
  features: { ai: true, calendarSync: false, groceryProvider: 'kroger' },
}

describe('buildDiagnostics', () => {
  it('lists only the whitelisted facts', () => {
    expect(buildDiagnostics(GOOD)).toBe(
      [
        'App: 1.2.3 (build 45)',
        'iOS/iPadOS: 26.1',
        'Device: iPad Pro 13-inch',
        'Database schema: 3',
        'Theme: dark',
        'Features: AI on, calendar sync off, grocery kroger',
      ].join('\n'),
    )
  })

  it('tolerates absent fields and features', () => {
    expect(buildDiagnostics({})).toBe(
      [
        'App: unknown',
        'OS: unknown',
        'Device: unknown',
        'Database schema: unknown',
        'Theme: unknown',
        'Features: AI off, calendar sync off, grocery off',
      ].join('\n'),
    )
    expect(buildDiagnostics()).toContain('Theme: unknown')
    expect(buildDiagnostics({ features: null })).toContain('grocery off')
  })

  it('drops every field that is not whitelisted (sentinel secrets and names)', () => {
    const SECRETS = [
      'SENTINEL_MEMBER_NAME_Grandma',
      'SENTINEL_HOUSEHOLD_The_Smiths',
      'SENTINEL_EVENT_Dentist',
      'SENTINEL_TASK_Take_out_trash',
      'SENTINEL_RECIPE_Lasagna',
      'SENTINEL_LIST_Milk',
      'SENTINEL_API_KEY_sk-123',
      'SENTINEL_TOKEN_ghp_abc',
      'SENTINEL_PIN_HASH',
      'sentinel@example.com',
    ]
    const hostile = {
      ...GOOD,
      memberName: SECRETS[0],
      householdName: SECRETS[1],
      events: [{ title: SECRETS[2] }],
      tasks: [{ title: SECRETS[3] }],
      recipes: [{ name: SECRETS[4] }],
      lists: [{ item: SECRETS[5] }],
      apiKey: SECRETS[6],
      token: SECRETS[7],
      pinHash: SECRETS[8],
      email: SECRETS[9],
      features: {
        ai: true,
        calendarSync: true,
        groceryProvider: 'kroger',
        accessToken: SECRETS[7],
        householdName: SECRETS[1],
      },
    } as unknown as DiagnosticsInput
    const out = buildDiagnostics(hostile)
    for (const s of SECRETS) expect(out).not.toContain(s)
    // token() strips '@', so also check the address with it removed.
    expect(out).not.toContain('sentinelexample')
    expect(out).toBe(
      [
        'App: 1.2.3 (build 45)',
        'iOS/iPadOS: 26.1',
        'Device: iPad Pro 13-inch',
        'Database schema: 3',
        'Theme: dark',
        'Features: AI on, calendar sync on, grocery kroger',
      ].join('\n'),
    )
  })

  it('reduces whitelisted values to short plain tokens (no email, newline or markup)', () => {
    const out = buildDiagnostics({
      ...GOOD,
      deviceModel: 'me@example.com\nSecond line <b>x</b> `code`',
      theme: 'x'.repeat(500),
      schemaVersion: Number.NaN,
    })
    expect(out).not.toContain('@')
    expect(out).not.toMatch(/[<>`]/)
    expect(out.split('\n')).toHaveLength(6)
    expect(out.split('\n').every((l) => l.length < 100)).toBe(true)
    expect(out).toContain('Database schema: unknown')
  })

  it('handles an Android build without a build number', () => {
    expect(buildDiagnostics({ appVersion: '1.0.0', os: 'android', osVersion: 35 }).split('\n').slice(0, 2)).toEqual([
      'App: 1.0.0',
      'Android: 35',
    ])
  })
})

describe('buildIssueBody', () => {
  it('has the template sections and the diagnostics last', () => {
    const body = buildIssueBody({ happened: 'A', expected: 'B', steps: '1. C', diagnostics: 'D' })
    expect(body).toBe(
      '### What happened\nA\n\n### What I expected\nB\n\n### Steps\n1. C\n\n### Diagnostics\n```\nD\n```\n',
    )
  })
})

describe('buildIssueUrl', () => {
  it('uses the repository labels and produces this exact URL for a fixture', () => {
    expect(ISSUE_LABELS).toEqual(['mobile', 'ui-feedback'])
    expect(buildIssueUrl({ title: 'Crash & burn', body: 'Line 1\nLine #2' })).toBe(
      'https://github.com/KurtLehnardt/OpenSlate/issues/new?title=Crash%20%26%20burn&body=Line%201%0ALine%20%232&labels=mobile%2Cui-feedback',
    )
  })

  it('points at the repository new-issue form with the default labels', () => {
    expect(GITHUB_NEW_ISSUE_URL).toBe(`${GITHUB_REPO_URL}/issues/new`)
    const u = new URL(buildIssueUrl({ title: 'T', body: 'B' }))
    expect(`${u.origin}${u.pathname}`).toBe('https://github.com/KurtLehnardt/OpenSlate/issues/new')
    expect(u.searchParams.get('title')).toBe('T')
    expect(u.searchParams.get('body')).toBe('B')
    expect(u.searchParams.get('labels')).toBe(ISSUE_LABELS.join(','))
  })

  it('accepts custom labels', () => {
    const u = new URL(buildIssueUrl({ title: 'T', body: 'B', labels: ['mobile', 'ios'] }))
    expect(u.searchParams.get('labels')).toBe('mobile,ios')
  })

  it('round-trips unicode, &, #, = and newlines', () => {
    const body = 'Zoë 日本語 🎉 & more # tag = x\nline2\r\nline3 100% ?q=1 +plus'
    const raw = buildIssueUrl({ title: 'Fish & chips #1 🐟', body })
    const u = new URL(raw)
    expect(u.searchParams.get('title')).toBe('Fish & chips #1 🐟')
    expect(u.searchParams.get('body')).toBe(body)
    // Exactly three parameters: a raw & or # in the text did not split the query.
    expect([...u.searchParams.keys()]).toEqual(['title', 'body', 'labels'])
    expect(u.hash).toBe('')
    expect(raw).not.toMatch(/[\n\r ]/)
  })

  it('truncates the body so the URL stays under the limit and ends cleanly', () => {
    const body = 'head\n' + 'é日🎉&# '.repeat(5000)
    const raw = buildIssueUrl({ title: 'Long', body })
    expect(raw.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH)
    expect(raw.length).toBeGreaterThan(MAX_ISSUE_URL_LENGTH - 100)
    // Never cut mid-escape: every % is followed by two hex digits, and it decodes.
    expect(raw).not.toMatch(/%(?![0-9A-F]{2})/)
    const decoded = new URL(raw).searchParams.get('body') as string
    expect(decoded.startsWith('head\n')).toBe(true)
    expect(decoded.endsWith('...')).toBe(true)
    expect(decoded).not.toContain('�')
  })

  describe('truncating a built body', () => {
    const diag = buildDiagnostics(GOOD)
    const built = (happened: string, diagnostics = diag) =>
      buildIssueBody({ happened, expected: 'e', steps: 's', diagnostics })
    const bodyOf = (raw: string) => new URL(raw).searchParams.get('body') as string

    it('keeps the closing fence when the cut lands inside the diagnostics', () => {
      const long = Array.from({ length: 400 }, (_, i) => `extra line ${i}`).join('\n')
      const raw = buildIssueUrl({ title: 'T', body: built('x'.repeat(5000), diag + '\n' + long) })
      expect(raw.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH)
      const decoded = bodyOf(raw)
      expect(decoded.trimEnd().endsWith('```')).toBe(true)
      expect((decoded.match(/```/g) ?? []).length % 2).toBe(0)
    })

    it('drops diagnostics lines from the end before the user text', () => {
      const text = 'h'.repeat(5760)
      const decoded = bodyOf(buildIssueUrl({ title: 'T', body: built(text) }))
      expect(decoded).toContain(text)
      expect(decoded).toContain('App: 1.2.3 (build 45)')
      expect(decoded).not.toContain('Features:')
      expect(decoded.trimEnd().endsWith('```')).toBe(true)
    })

    it('keeps the first diagnostics line and cuts the user text when it is very long', () => {
      const raw = buildIssueUrl({ title: 'T', body: built('日本語🎉 '.repeat(5000)) })
      expect(raw.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH)
      const decoded = bodyOf(raw)
      expect(decoded).toContain('### Diagnostics\n```\nApp: 1.2.3 (build 45)\n```')
      expect(decoded).not.toContain('Device:')
      expect(decoded.startsWith('### What happened\n')).toBe(true)
      expect(raw).not.toMatch(/%(?![0-9A-F]{2})/)
    })

    it('still fits when the first diagnostics line alone is huge', () => {
      const raw = buildIssueUrl({ title: 'T', body: built('a', 'v'.repeat(9000)) })
      expect(raw.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH)
      expect(bodyOf(raw).trimEnd().endsWith('```')).toBe(true)
    })

    it('leaves a body that fits untouched', () => {
      const body = built('short')
      expect(bodyOf(buildIssueUrl({ title: 'T', body }))).toBe(body)
    })
  })

  it('does not split a surrogate pair at any truncation point', () => {
    for (let pad = 0; pad < 12; pad++) {
      const raw = buildIssueUrl({ title: 'T', body: 'a'.repeat(pad) + '🎉'.repeat(3000) })
      expect(raw.length).toBeLessThanOrEqual(MAX_ISSUE_URL_LENGTH)
      expect(() => decodeURIComponent(raw.split('body=')[1].split('&')[0])).not.toThrow()
    }
  })

  it('leaves a short body untouched and caps a huge title', () => {
    const raw = buildIssueUrl({ title: 'x'.repeat(5000), body: 'ok' })
    expect(new URL(raw).searchParams.get('title')).toHaveLength(200)
    expect(new URL(raw).searchParams.get('body')).toBe('ok')
  })

  it('survives lone surrogates in the input', () => {
    expect(() => buildIssueUrl({ title: 'a\ud800', body: 'b\udc00' })).not.toThrow()
  })
})

describe('buildShareText', () => {
  it('puts the title above the body', () => {
    expect(buildShareText(' T ', 'B')).toBe('T\n\nB')
    expect(buildShareText('', 'B')).toBe('B')
  })
})
