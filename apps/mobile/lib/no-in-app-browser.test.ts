/**
 * The App Store age rating answer "Unrestricted Web Access: No" (#216, apps/mobile/store/app-store-listing.md)
 * holds only while the app has no in-app web browsing. Apple defines that capability as "Users can navigate
 * to any webpage within the app or freely browse the web", including an embedded browser, so every web link
 * opens outside the app with Linking.openURL. This guard fails if an in-app browser or a web view comes back.
 *
 * The one allowed system web sheet is Kroger sign-in (WebBrowser.openAuthSessionAsync, an
 * ASWebAuthenticationSession for Kroger's own sign-in page, Labs, off by default).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const DIRS = ['app', 'components', 'lib', 'hooks', 'contexts', 'modules']
const SKIPPED = /(^|\/)(node_modules|ios|android|dist)\//
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/

/** A pattern that means in-app web browsing, and why it is not allowed. */
const FORBIDDEN: readonly [RegExp, string][] = [
  [/\bopenBrowserAsync\b/, 'expo-web-browser openBrowserAsync opens an in-app browser'],
  [/['"`]react-native-webview['"`]/, 'react-native-webview embeds a browser'],
  [/['"`]@expo\/dom-webview['"`]/, '@expo/dom-webview embeds a web view'],
  [/^\s*['"]use dom['"]/m, "an Expo DOM component ('use dom') runs in a web view"],
  [/\bWebView\b/, 'a WebView component embeds a browser'],
]

/** Files allowed to open a system web sheet, and the only call they may use for it. */
const AUTH_SESSION_ALLOWED = new Set(['components/grocery/krogerRuntime.ts'])

function sourceFiles(): string[] {
  return DIRS.flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .map((rel) => join(ROOT, dir, String(rel)))
      .filter((abs) => SOURCE.test(abs) && !/\.test\.(ts|tsx)$/.test(abs))
      .filter((abs) => !SKIPPED.test(relative(ROOT, abs)) && statSync(abs).isFile())
  )
}

/** Every problem in one file's text. Empty means clean. */
function problemsIn(rel: string, text: string): string[] {
  const out = FORBIDDEN.filter(([re]) => re.test(text)).map(([, why]) => `${rel}: ${why}`)
  if (/\bopenAuthSessionAsync\b/.test(text) && !AUTH_SESSION_ALLOWED.has(rel)) {
    out.push(`${rel}: openAuthSessionAsync is allowed only for Kroger sign-in`)
  }
  return out
}

describe('no in-app web browsing (App Store age rating, #216)', () => {
  it('scans the app source', () => {
    expect(sourceFiles().length).toBeGreaterThan(100)
  })

  it('finds no in-app browser or web view in the app', () => {
    const problems = sourceFiles().flatMap((abs) => {
      const rel = relative(ROOT, abs).split('\\').join('/')
      return problemsIn(rel, readFileSync(abs, 'utf8'))
    })
    expect(problems).toEqual([])
  })

  it.each([
    ['lib/open-source-url.ts', "import * as WebBrowser from 'expo-web-browser'\nawait WebBrowser.openBrowserAsync(url)"],
    ['components/Help.tsx', "import { WebView } from 'react-native-webview'"],
    ['components/Dom.tsx', "'use dom'\nexport default function Dom() { return null }"],
    ['lib/x.ts', "import '@expo/dom-webview'"],
    ['app/settings/about.tsx', 'await WebBrowser.openAuthSessionAsync(url, "x://")'],
  ])('catches in-app browsing coming back in %s', (rel, text) => {
    expect(problemsIn(rel, text)).not.toEqual([])
  })

  it('allows Kroger sign-in and system links', () => {
    expect(problemsIn('components/grocery/krogerRuntime.ts', 'await WebBrowser.openAuthSessionAsync(url, cb)')).toEqual([])
    expect(problemsIn('lib/open-source-url.ts', 'await Linking.openURL(url)')).toEqual([])
  })
})
