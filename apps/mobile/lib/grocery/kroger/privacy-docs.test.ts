import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { KROGER_SECURE_KEYS, SECURE_KEYS } = await import('../../db/kv')

/**
 * Absolute claims that stopped being true once Sign in with Kroger sends data through the
 * developer's token server. Each may still be made, but only in the same sentence group (a bullet,
 * a numbered item or a paragraph) as a "Sign in with Kroger" exception; "keeps nothing" also needs
 * the host's logs mentioned next to it.
 */
const ABSOLUTE_CLAIMS: Array<{ claim: RegExp; needs: RegExp[] }> = [
  { claim: /\bruns no server\b/i, needs: [/Sign in with Kroger/] },
  { claim: /\bno developer server\b/i, needs: [/Sign in with Kroger/] },
  { claim: /\bsends nothing to the developer\b/i, needs: [/Sign in with Kroger/] },
  { claim: /\bno log\b/i, needs: [/Sign in with Kroger/] },
  // "No sign-in to OpenSlate" (or to a calendar account) stays true; a bare "no sign-in" does not.
  { claim: /\bno sign-in\b(?!\s+to\s+(?:OpenSlate|Google))/i, needs: [/Sign in with Kroger/] },
  { claim: /\bnobody\b[^.]*\bsigns? (?:up|in)\b/i, needs: [/Sign in with Kroger/] },
  { claim: /\bdeveloper receives nothing\b/i, needs: [/Sign in with Kroger/] },
  { claim: /\bkeeps nothing\b/i, needs: [/Sign in with Kroger|token server/, /\blogs?\b/] },
  { claim: /\bno cloud\b/i, needs: [/Sign in with Kroger/] },
]

/** A document cut into bullets, numbered items and paragraphs, each with its wrapped lines joined. */
function units(text: string): string[] {
  return text
    .split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/)
    .map((u) => u.replace(/\s+/g, ' ').trim())
    .filter((u) => u !== '')
}

/** Every unit that makes an absolute claim without the Sign in with Kroger exception next to it. */
export function unqualifiedClaims(text: string): string[] {
  const out: string[] = []
  for (const u of units(text)) {
    for (const { claim, needs } of ABSOLUTE_CLAIMS) {
      if (claim.test(u) && !needs.every((n) => n.test(u))) out.push(`${claim.source}: ${u.slice(0, 160)}`)
    }
  }
  return out
}

const repo = join(import.meta.dirname, '../../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

/**
 * The words a screen shows, as text for unqualifiedClaims: each JSX text node and each string literal
 * becomes its own paragraph, so a claim and its exception count only when they are in the same string.
 */
export function screenStrings(source: string): string {
  const jsxText = /(?<=>)([^<>{}]*[A-Za-z][^<>{}]*)(?=<)/g
  const texts = [...source.matchAll(jsxText)].map((m) => m[1])
  const rest = source.replace(jsxText, '')
  const literals = [...rest.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3])
  return [...texts, ...literals].map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t !== '').join('\n\n')
}

/** What each Kroger Keychain item is called in the privacy documents. */
const KEYCHAIN_WORDS: Record<(typeof KROGER_SECURE_KEYS)[number], RegExp> = {
  [SECURE_KEYS.krogerClientId]: /client id/,
  [SECURE_KEYS.krogerClientSecret]: /client secret/,
  [SECURE_KEYS.krogerAccessToken]: /access token/,
  [SECURE_KEYS.krogerRefreshToken]: /refresh token/,
  [SECURE_KEYS.krogerExpiresAt]: /expiry/,
  [SECURE_KEYS.krogerTokenIssuer]: /which Kroger app issued the tokens[^.]*`openslate\.kroger_token_issuer`/,
}

describe('privacy documents cover the Kroger Labs feature', () => {
  const policy = read('PRIVACY.md')

  it('keeps the docs copy identical to PRIVACY.md', () => {
    expect(read('docs/privacy-policy.md')).toBe(policy)
  })

  it('keeps what the Calendar sync change (#259) added, next to the Kroger text', () => {
    expect(policy).toMatch(/\*\*Calendars\.\*\* Calendar data is read and written on this device only/)
    expect(policy).toMatch(/- \[x\] Calendar sync with the device's own calendars/)
    expect(policy).toMatch(/- \[ \] Any new network calendar feature/)
    expect(policy).toMatch(/- \[x\] Kroger \(Labs, bring your own credentials\)/)
    expect(policy).toMatch(/\| 2026-12-12 \|[^\n]*videos/)
    // Calendar subscriptions shipped, so the "not in this version" list keeps only the sign-in to a calendar service and the grocery providers beyond Kroger.
    expect(policy).toMatch(/Sign-in to a calendar service/)
    expect(policy).toMatch(/Grocery and delivery providers other than Kroger/)
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/sign-in to a calendar service/)
    expect(safety).toMatch(/grocery or delivery providers other than the Kroger Labs feature/)
  })

  it('says list item names are sent to Kroger when the user turns it on and searches', () => {
    expect(policy).toMatch(/Kroger grocery cart \(Settings, Labs, off by default\)/)
    expect(policy).toMatch(/names of the unchecked items on that list/)
  })

  it('says the credentials stay in the Keychain on the device and out of backups', () => {
    expect(policy).toMatch(/client id, client secret, sign-in access token, sign-in refresh token/)
    expect(policy).toMatch(/never put in an OpenSlate backup file/)
    expect(policy).toMatch(/not in OpenSlate backup files, but an iOS device backup[^.]*includes the app's data/)
    expect(policy).toMatch(/Erase all data/)
  })

  it('says the app saves nothing Kroger returns and never checks out', () => {
    expect(policy).toMatch(/nothing that Kroger returns is saved/i)
    expect(policy).toMatch(/never checks out/)
  })

  it('no longer claims the app writes no Keychain items beyond the PIN, and has a change history row', () => {
    expect(policy).not.toMatch(/The app writes no other Keychain items\./)
    expect(policy).toMatch(/\| 2026-12-19 \|[^\n]*Kroger/)
  })

  it('is in the data safety notes and both store listings', () => {
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/Kroger grocery cart \(Labs, off by default\)/)
    expect(safety).toMatch(/iOS Keychain, this device only, never in an OpenSlate backup file/)
    const listing = read('apps/mobile/store/app-store-listing.md')
    expect(listing).toMatch(/LABS \(OPTIONAL, OFF BY DEFAULT\)/)
    expect(listing).toMatch(/item\s+names\s+on\s+the\s+list\s+and\s+your\s+chosen\s+store\s+are\s+sent\s+from\s+your\s+device\s+to\s+Kroger/)
  })

  it('keeps the iPad and iPhone only Kroger feature out of the Play description', () => {
    // krogerSupported(Platform.OS) is false on Android, so advertising the cart on Play would misdescribe the app.
    const play = read('apps/mobile/store/play-store-listing.md')
    const start = play.indexOf('### Full description')
    const open = play.indexOf('```', start)
    const description = play.slice(open + 3, play.indexOf('```', open + 3))
    expect(start).toBeGreaterThan(-1)
    expect(description.length).toBeGreaterThan(1000)
    expect(description).not.toMatch(/Kroger/)
  })

  it('M7: says what passes through the OpenSlate token server in Sign in with Kroger mode', () => {
    expect(policy).toMatch(/Sign in with Kroger/)
    expect(policy).toMatch(/OpenSlate token server/)
    expect(policy).toMatch(/one-time sign-in code, the code verifier and the refresh token/)
    expect(policy).toMatch(/stores none of them/)
    expect(policy).toMatch(/list item names[^.]*still go straight from your device to Kroger/i)
    expect(policy).toMatch(/\| 2026-12-20 \|[^\n]*Sign in with Kroger/)
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/Sign in with Kroger/)
    expect(safety).toMatch(/changes the App Store privacy answers/)
    expect(read('apps/mobile/store/app-store-listing.md')).toMatch(/OpenSlate\s+token\s+server/)
  })

  it('makes no absolute "no server, nothing to the developer" claim without the Sign in with Kroger exception', () => {
    const docs = ['PRIVACY.md', 'docs/privacy-policy.md', 'apps/mobile/store/data-safety.md', 'apps/mobile/store/app-store-listing.md', 'apps/mobile/store/play-store-listing.md']
    for (const f of docs) expect(unqualifiedClaims(read(f)), f).toEqual([])
  })

  it('says the IP address and the sign-in code, verifier and refresh token pass through the developer\'s server, and the host may log IPs', () => {
    const safety = read('apps/mobile/store/data-safety.md')
    for (const [name, text] of [
      ['PRIVACY.md', policy],
      ['data-safety.md', safety],
    ]) {
      expect(text, name).toMatch(/IP address and the Kroger sign-in code, (?:its )?code verifier and (?:the )?refresh token pass through the developer's token server/)
      expect(text, name).toMatch(/host \(Vercel\) may log (?:your|the) IP address/)
    }
    expect(read('apps/mobile/store/app-store-listing.md').replace(/\s+/g, ' ')).toMatch(/its host may log your IP address/)
  })

  it('documents every Kroger Keychain item the app writes, and no other', () => {
    // Adding a key to KROGER_SECURE_KEYS without a word for it here (and in the documents) fails.
    expect(Object.keys(KEYCHAIN_WORDS).sort()).toEqual([...KROGER_SECURE_KEYS].sort())
    const keychainItem = (text: string, marker: RegExp) => {
      const unit = units(text).find((u) => marker.test(u))
      expect(unit, String(marker)).toBeDefined()
      return unit ?? ''
    }
    const documented = [
      ['PRIVACY.md', keychainItem(policy, /^- \*\*Kroger Labs feature \(off by default\):\*\*[^.]*Keychain/)],
      ['data-safety.md', keychainItem(read('apps/mobile/store/data-safety.md'), /^9\. \*\*Kroger grocery cart/)],
    ] as const
    for (const [name, unit] of documented) {
      for (const key of KROGER_SECURE_KEYS) expect(unit, `${name}: ${key}`).toMatch(KEYCHAIN_WORDS[key])
      // Any Keychain item named in the text is one the app really writes.
      for (const m of unit.matchAll(/`(openslate\.kroger_[a-z_]+)`/g)) expect(KROGER_SECURE_KEYS as readonly string[], name).toContain(m[1])
    }
  })

  it('makes no absolute claim without the Sign in with Kroger exception in the Settings screens', () => {
    const dir = join(repo, 'apps/mobile/app/settings')
    const screens = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.tsx'))
    expect(screens).toEqual(expect.arrayContaining(['about.tsx', 'grocery.tsx']))
    for (const f of screens) expect(unqualifiedClaims(screenStrings(readFileSync(join(dir, f), 'utf8'))), f).toEqual([])
    // The grocery screen says, before the sign-in, that it passes through the developer's server. What that server and
    // its host see is in the privacy documents (#545).
    const grocery = screenStrings(read('apps/mobile/app/settings/grocery.tsx'))
    expect(grocery).toMatch(/The sign-in passes through OpenSlate's server\./)
  })

  it('flags the old Settings wording', () => {
    const oldGrocery = `<Text style={styles.hint}>
                Kroger's own sign-in page opens. The app never sees your Kroger password. The one-time sign-in code and the renewal token pass through
                OpenSlate's token server, which keeps nothing. Your list items go straight from this device to Kroger.
              </Text>`
    const oldAbout = `<Text style={styles.localNote}>
          Everything is stored on this device. No account, no cloud.
        </Text>`
    expect(unqualifiedClaims(screenStrings(oldGrocery))).not.toEqual([])
    expect(unqualifiedClaims(screenStrings(oldAbout))).not.toEqual([])
    // A claim in one string and its exception in another does not count.
    expect(unqualifiedClaims(screenStrings(`const a = 'No cloud.'\nconst b = 'Sign in with Kroger'`))).not.toEqual([])
    expect(unqualifiedClaims(screenStrings(`<Text>No cloud, except Sign in with Kroger.</Text>`))).toEqual([])
  })

  it('names the token server secret KROGER_BROKER_CLIENT_SECRET in the app env example, and a separate Kroger app', () => {
    const env = read('apps/mobile/.env.example')
    expect(env).toMatch(/KROGER_BROKER_CLIENT_SECRET/)
    expect(env).not.toMatch(/\bKROGER_CLIENT_SECRET\b/)
    expect(env.replace(/[#\s]+/g, ' ')).toMatch(/a separate Kroger app, never the web app's/)
  })

  describe('the absolute claim check fails on the old wording', () => {
    it.each([
      ['PRIVACY.md short version', '- The developer runs no server for this app, and the app sends nothing to the developer. The developer sees only what someone chooses to post.'],
      ['PRIVACY.md children', '- The app has no accounts. Nobody, including children, signs up, signs in, or gives personal information to the developer through the app.'],
      ['PRIVACY.md third parties', '- The app sends nothing to the developer. There is no developer server, no database and no log.'],
      ['data-safety.md fact 1', '1. **No accounts and no developer server.** All household data is local. The app sends nothing to the developer.'],
      ['a listing', 'Admins can lock the\nsettings behind a PIN. There is no account and no sign-in.'],
      ['a token server line without the logs', '- With Sign in with Kroger, the code passes through the OpenSlate token server, which keeps nothing.'],
      ['a claim whose exception is in another bullet', '- The developer runs no server.\n- Sign in with Kroger sends the code to the developer.'],
    ])('%s', (_name, text) => {
      expect(unqualifiedClaims(text)).not.toEqual([])
    })

    it('accepts each claim with its exception in the same item', () => {
      expect(unqualifiedClaims('- The developer runs no server for this app, except Sign in with Kroger (item 7).')).toEqual([])
      expect(unqualifiedClaims('The token server keeps nothing for Sign in with Kroger, but its host logs IP addresses.')).toEqual([])
    })
  })
})
