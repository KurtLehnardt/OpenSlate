/**
 * The App Store age rating answer "Unrestricted Web Access: No" (#216, apps/mobile/store/app-store-listing.md)
 * holds only while the app has no in-app web browsing. Apple defines that capability as "Users can navigate
 * to any webpage within the app or freely browse the web", including an embedded browser, so every web link
 * opens outside the app with Linking.openURL. This guard fails if an in-app browser or a web view comes back,
 * in TypeScript or JavaScript anywhere in the app, or in the native Swift and Objective-C of the local modules.
 *
 * Two system web sheets are allowed, both in Kroger (Labs, off by default) and both in one file, the only one
 * that may import expo-web-browser, so no other browsing call from that package can slip in under another name:
 *
 * - Kroger sign-in (WebBrowser.openAuthSessionAsync, an ASWebAuthenticationSession for Kroger's own page).
 * - The cart page (#478): one openBrowserAsync call, a Safari view inside the app, because an address handed to
 *   iOS opens the store's own app. It is reached only through createCartPageOpener, which shows nothing but an
 *   address on the cart allow-list (lib/grocery/kroger/cart-page.test.ts). The person can follow links on the
 *   store's page, so the age rating answer has to be decided again before the next submission (see the listing).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
// packages/shared is bundled into the app (70+ files import @skylite/shared), so it is scanned too.
const DIRS = ['app', 'components', 'lib', 'hooks', 'contexts', 'modules', 'theme', '../../packages/shared/src']
const SKIPPED = /(^|\/)(node_modules|ios\/Pods|android|dist|build)\//
const SCRIPT = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const NATIVE = /\.(swift|m|mm)$/

/** A pattern in script source that means in-app web browsing, and why it is not allowed. */
const FORBIDDEN_SCRIPT: readonly [RegExp, string][] = [
  [/\bopenBrowserAsync\b/, 'expo-web-browser openBrowserAsync opens an in-app browser'],
  [/['"`]react-native-webview['"`]/, 'react-native-webview embeds a browser'],
  [/['"`]@expo\/dom-webview['"`]/, '@expo/dom-webview embeds a web view'],
  [/^\s*['"]use dom['"]/m, "an Expo DOM component ('use dom') runs in a web view"],
  [/\bWebView\b/, 'a WebView component embeds a browser'],
]

/** Native classes that show web pages inside the app. */
const FORBIDDEN_NATIVE = /\b(SFSafariViewController|WKWebView|UIWebView)\b/

/** Any import, re-export, require or dynamic import of expo-web-browser. */
const WEB_BROWSER_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"`]expo-web-browser(?:\/[^'"`]*)?['"`]/

/** The only file that may import expo-web-browser, for Kroger sign-in. */
const WEB_BROWSER_ALLOWED = new Set(['components/grocery/krogerRuntime.ts'])

/** The one in-app browser call, written exactly so: behind the opener that checks the cart allow-list. */
const CART_PAGE_CALL =
  /createCartPageOpener\(presentation, \(url\) =>\s*Platform\.OS === 'ios' \? WebBrowser\.openBrowserAsync\(url\) : Linking\.openURL\(url\)\s*\)/

/** Files at the app root that hold code: the entry point and the build configuration. */
const ROOT_FILES = ['index.ts', 'app.config.ts', 'metro.config.js', 'babel.config.js']

function walk(dir: string, keep: RegExp): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true })
    .map((rel) => join(ROOT, dir, String(rel)))
    .filter((abs) => keep.test(abs) && !SKIPPED.test(relative(ROOT, abs).split('\\').join('/')))
    .filter((abs) => statSync(abs).isFile())
}

function scriptFiles(): string[] {
  const fromDirs = DIRS.flatMap((dir) => walk(dir, SCRIPT)).filter((abs) => !/\.test\.(ts|tsx)$/.test(abs))
  return [...fromDirs, ...ROOT_FILES.map((f) => join(ROOT, f))]
}

function nativeFiles(): string[] {
  return walk('modules', NATIVE)
}

const relOf = (abs: string) => relative(ROOT, abs).split('\\').join('/')

/** Every problem in one script file's text. Empty means clean. */
function scriptProblems(rel: string, text: string): string[] {
  // Only the first such call, only in its own file, is taken out before the scan.
  const scanned = WEB_BROWSER_ALLOWED.has(rel) ? text.replace(CART_PAGE_CALL, '') : text
  const out = FORBIDDEN_SCRIPT.filter(([re]) => re.test(scanned)).map(([, why]) => `${rel}: ${why}`)
  if (WEB_BROWSER_IMPORT.test(text) && !WEB_BROWSER_ALLOWED.has(rel)) {
    out.push(`${rel}: expo-web-browser may be imported only for Kroger sign-in (components/grocery/krogerRuntime.ts)`)
  }
  if (/\bopenAuthSessionAsync\b/.test(text) && !WEB_BROWSER_ALLOWED.has(rel)) {
    out.push(`${rel}: openAuthSessionAsync is allowed only for Kroger sign-in`)
  }
  return out
}

/** Every problem in one native file's text. Empty means clean. */
function nativeProblems(rel: string, text: string): string[] {
  const m = text.match(FORBIDDEN_NATIVE)
  return m ? [`${rel}: ${m[1]} shows web pages inside the app`] : []
}

describe('no in-app web browsing (App Store age rating, #216)', () => {
  it('scans the app source, the root files and the native module code', () => {
    const scripts = scriptFiles().map(relOf)
    expect(scripts.length).toBeGreaterThan(100)
    expect(scripts).toContain('index.ts')
    expect(scripts).toContain('app.config.ts')
    expect(scripts.some((f) => f.startsWith('theme/'))).toBe(true)
    expect(scripts.some((f) => f.startsWith('../../packages/shared/src/'))).toBe(true)
    expect(nativeFiles().map(relOf).some((f) => f.endsWith('.swift'))).toBe(true)
  })

  it('finds no in-app browser or web view in the scripts', () => {
    expect(scriptFiles().flatMap((abs) => scriptProblems(relOf(abs), readFileSync(abs, 'utf8')))).toEqual([])
  })

  it('finds no web view class in the native module code', () => {
    expect(nativeFiles().flatMap((abs) => nativeProblems(relOf(abs), readFileSync(abs, 'utf8')))).toEqual([])
  })

  const CART_CALL =
    "createCartPageOpener(presentation, (url) =>\n  Platform.OS === 'ios' ? WebBrowser.openBrowserAsync(url) : Linking.openURL(url)\n)"

  it('allows the cart page call in its one place, and it is there', () => {
    const runtime = readFileSync(join(ROOT, 'components/grocery/krogerRuntime.ts'), 'utf8')
    expect(runtime).toMatch(CART_PAGE_CALL)
    expect(scriptProblems('components/grocery/krogerRuntime.ts', CART_CALL)).toEqual([])
  })

  it.each([
    ['components/grocery/krogerRuntime.ts', `${CART_CALL}\nawait WebBrowser.openBrowserAsync(anything)`],
    ['components/grocery/krogerRuntime.ts', `${CART_CALL}\n${CART_CALL}`],
    ['components/grocery/krogerRuntime.ts', 'export const open = (url) => WebBrowser.openBrowserAsync(url)'],
    ['app/grocery/kroger-send.tsx', CART_CALL],
    ['lib/open-source-url.ts', "import * as WebBrowser from 'expo-web-browser'\nawait WebBrowser.openBrowserAsync(url)"],
    ['lib/sneaky.ts', "import * as WB from 'expo-web-browser'\nawait WB['open' + 'BrowserAsync'](url)"],
    ['lib/sneaky-require.js', "const WB = require('expo-web-browser')"],
    ['lib/sneaky-dynamic.ts', "const WB = await import('expo-web-browser')"],
    ['components/Help.tsx', "import { WebView } from 'react-native-webview'"],
    ['components/Dom.tsx', "'use dom'\nexport default function Dom() { return null }"],
    ['lib/x.ts', "import '@expo/dom-webview'"],
    ['app/settings/about.tsx', 'await WebBrowser.openAuthSessionAsync(url, "x://")'],
    ['theme/x.ts', "import { openBrowserAsync } from 'expo-web-browser'"],
  ])('catches in-app browsing coming back in %s', (rel, text) => {
    expect(scriptProblems(rel, text)).not.toEqual([])
  })

  it.each([
    ['modules/x/ios/Web.swift', 'let vc = SFSafariViewController(url: url)'],
    ['modules/x/ios/Web.m', 'WKWebView *view = [[WKWebView alloc] init];'],
    ['modules/x/ios/Old.mm', 'UIWebView *view;'],
  ])('catches a native web view in %s', (rel, text) => {
    expect(nativeProblems(rel, text)).not.toEqual([])
  })

  it('allows Kroger sign-in, system links and the expo-web-browser config plugin entry', () => {
    expect(
      scriptProblems('components/grocery/krogerRuntime.ts', "import * as WebBrowser from 'expo-web-browser'\nawait WebBrowser.openAuthSessionAsync(url, cb)")
    ).toEqual([])
    expect(scriptProblems('lib/open-source-url.ts', 'await Linking.openURL(url)')).toEqual([])
    expect(scriptProblems('app.config.ts', "plugins: [\n    'expo-web-browser',\n  ]")).toEqual([])
    expect(nativeProblems('modules/x/ios/Ok.swift', 'import Vision')).toEqual([])
  })
})
