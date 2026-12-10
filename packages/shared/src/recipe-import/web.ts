/**
 * Recipe from a web page: pure HTML in, recipe draft out. No fetch, no DOM, no
 * Node, no React imports, so the web app and the iPad app can share it. The
 * caller downloads the page (apps/mobile/lib/recipe-import/fetch-page.ts) and
 * hands over the text.
 *
 * Order of preference:
 *   1. schema.org Recipe in JSON-LD (<script type="application/ld+json">),
 *      including @graph, arrays, @type arrays and nested mainEntity.
 *   2. schema.org Recipe in microdata (itemscope + itemtype + itemprop).
 *   3. The readable main text of the page, through parseRecipeText.
 *
 * Safety:
 * - Input over MAX_HTML_CHARS is refused up front.
 * - The HTML is read by one hand written scanner (no regex over the page), so
 *   work grows in proportion to the input. Element count, nesting depth and the
 *   JSON-LD walk are all capped.
 * - JSON.parse runs only on script blocks under MAX_JSON_CHARS that nest at most
 *   MAX_JSON_DEPTH deep (checked by a linear scan first), inside try/catch.
 * - It never throws. Images are returned as an address only; nothing is fetched.
 */

import { durationToMinutes, parseRecipeText } from './text'

/** Largest page read. The iPad fetch stops at the same size (2 MB). */
export const MAX_HTML_CHARS = 2 * 1024 * 1024
/** Largest single JSON-LD block that is parsed. */
const MAX_JSON_CHARS = 1_000_000
/** Deepest bracket nesting that JSON.parse is asked to read (real recipes nest under 10). */
const MAX_JSON_DEPTH = 40
/** Most elements kept; the rest of a huge page is ignored. */
const MAX_NODES = 80_000
/** Deepest element nesting kept as a tree. */
const MAX_DEPTH = 200
/** Most tags and text pieces the scanner reads; the rest of a bigger page is ignored. */
const MAX_TOKENS = 250_000
/** Most JSON values the Recipe search visits. */
const JSON_VISIT_BUDGET = 20_000
/** Most ingredient lines and steps kept. */
const MAX_ITEMS = 300
/** Longest ingredient line, step, or description kept. */
const MAX_LINE_CHARS = 2000
const MAX_DESCRIPTION_CHARS = 1000
const MAX_TAGS = 50
/** Most microdata properties kept per scope, and most values read for one list property. */
const MAX_PROPS = 5000
const MAX_LIST_PROPS = 400
/** The text fallback hands the parser at most this much text (it reads 100,000 itself). */
const MAX_FALLBACK_TEXT = 120_000

export type WebExtractErrorCode = 'too_large' | 'not_a_recipe' | 'needs_login' | 'paywall'

export interface WebExtractError {
  error: WebExtractErrorCode
  message: string
}

export interface WebRecipeDraft {
  title: string
  description: string
  /** One ingredient per entry, as written on the page. */
  ingredients: string[]
  steps: string[]
  /** Yield text such as "4 servings". */
  servings?: string
  prepMinutes?: number
  cookMinutes?: number
  totalMinutes?: number
  /** Keywords from the page, for suggestTags. */
  keywords: string[]
  category: string[]
  cuisine: string[]
  /** Absolute http(s) address of the main image. Never downloaded here. */
  imageUrl?: string
  /** The page address the recipe came from, as passed in. */
  sourceUrl: string
  /** Where the recipe was found. */
  source: 'json-ld' | 'microdata' | 'text'
  warnings: string[]
  /** A list was cut at the limit, or the page was cut. Pass to suggestTags: no diet tag then. */
  truncated: boolean
}

export type WebExtractResult = WebRecipeDraft | WebExtractError

export function isWebExtractError(r: WebExtractResult): r is WebExtractError {
  return 'error' in r
}

export const WEB_ERROR_MESSAGES: Record<WebExtractErrorCode, string> = {
  too_large: 'That page is too large to read (over 2 MB).',
  not_a_recipe: 'Could not find a recipe on that page.',
  needs_login: 'That page needs you to sign in, so the recipe could not be read.',
  paywall: 'That page is behind a paywall, so the recipe could not be read.',
}

function fail(code: WebExtractErrorCode): WebExtractError {
  return { error: code, message: WEB_ERROR_MESSAGES[code] }
}

// ---------------------------------------------------------------------------
// Characters, entities, tag stripping
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚',
  ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', bull: '•',
  middot: '·', deg: '°', times: '×', divide: '÷', frac12: '½', frac14: '¼',
  frac34: '¾', frac13: '⅓', frac23: '⅔', frac18: '⅛', frac38: '⅜', frac58: '⅝',
  frac78: '⅞', copy: '©', reg: '®', trade: '™', deg_: '°', prime: '′', Prime: '″',
  eacute: 'é', Eacute: 'É', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à',
  aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', ccedil: 'ç',
  iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï', ntilde: 'ñ', oacute: 'ó',
  ograve: 'ò', ocirc: 'ô', otilde: 'õ', ouml: 'ö', uacute: 'ú', ugrave: 'ù',
  ucirc: 'û', uuml: 'ü', szlig: 'ß', oslash: 'ø', aelig: 'æ', oelig: 'œ',
  yuml: 'ÿ', euro: '€', pound: '£', cent: '¢', yen: '¥', sect: '§', para: '¶',
  plusmn: '±', micro: 'µ', iexcl: '¡', iquest: '¿', shy: '', zwnj: '', zwj: '',
}

function isHexDigit(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)
}

function codePointToString(cp: number): string {
  if (!(cp > 0) || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return ''
  try {
    return String.fromCodePoint(cp)
  } catch {
    return ''
  }
}

/** Decodes named and numeric HTML entities in one linear pass. Unknown entities stay as written. */
export function decodeHtmlEntities(s: string): string {
  let amp = s.indexOf('&')
  if (amp < 0) return s
  const out: string[] = []
  let last = 0
  while (amp >= 0) {
    // An entity is at most about 10 characters long: look only that far for ';'.
    const limit = Math.min(s.length, amp + 12)
    let semi = -1
    for (let j = amp + 1; j < limit; j++) {
      const c = s.charCodeAt(j)
      if (c === 59) {
        semi = j
        break
      }
      // Entity names are letters, digits, '#', and 'x'.
      if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 35)) break
    }
    let replacement: string | null = null
    if (semi > amp + 1) {
      const body = s.slice(amp + 1, semi)
      if (body.charCodeAt(0) === 35) {
        const hex = body.charCodeAt(1) === 120 || body.charCodeAt(1) === 88
        const digits = body.slice(hex ? 2 : 1)
        let ok = digits.length > 0
        for (let k = 0; k < digits.length && ok; k++) {
          const c = digits.charCodeAt(k)
          ok = hex ? isHexDigit(c) : c >= 48 && c <= 57
        }
        if (ok) replacement = codePointToString(parseInt(digits, hex ? 16 : 10))
      } else if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)) {
        replacement = NAMED_ENTITIES[body]
      }
    }
    if (replacement !== null) {
      out.push(s.slice(last, amp), replacement)
      last = semi + 1
      amp = s.indexOf('&', last)
    } else {
      amp = s.indexOf('&', amp + 1)
    }
  }
  out.push(s.slice(last))
  return out.join('')
}

function isSpaceCode(c: number): boolean {
  return c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x200b || c === 0xfeff || c === 0x2007 || c === 0x202f
}

/** Collapses every run of whitespace (and zero width spaces) to one space and trims. */
function collapseSpace(s: string): string {
  const out: string[] = []
  let start = -1
  let pendingSpace = false
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (isSpaceCode(c) || c === 0x200c || c === 0x200d) {
      if (start >= 0) {
        out.push(s.slice(start, i))
        start = -1
      }
      pendingSpace = out.length > 0
    } else {
      if (start < 0) {
        if (pendingSpace) out.push(' ')
        pendingSpace = false
        start = i
      }
    }
  }
  if (start >= 0) out.push(s.slice(start))
  return out.join('')
}

const BREAK_TAGS = new Set([
  'br', 'p', 'li', 'div', 'tr', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'dt', 'dd',
  'table', 'blockquote', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'form', 'hr', 'pre',
])

/**
 * Removes tags from a string that may hold markup (JSON-LD strings often do).
 * Block tags and <br> become line breaks when `keepBreaks`, spaces otherwise.
 * Entities are decoded after the tags are gone, so "&lt;b&gt;" stays text.
 */
export function stripTags(s: string, keepBreaks = false): string {
  if (s.indexOf('<') < 0) return finishText(decodeHtmlEntities(s), keepBreaks)
  const out: string[] = []
  let i = 0
  const n = s.length
  while (i < n) {
    const lt = s.indexOf('<', i)
    if (lt < 0) {
      out.push(s.slice(i))
      break
    }
    out.push(s.slice(i, lt))
    const c = s.charCodeAt(lt + 1)
    const isTag = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 47 || c === 33 || c === 63
    if (!isTag) {
      out.push('<')
      i = lt + 1
      continue
    }
    const gt = s.indexOf('>', lt + 1)
    if (gt < 0) {
      // No closing '>': the rest is text, not a tag.
      out.push(s.slice(lt))
      break
    }
    let j = lt + 1
    if (s.charCodeAt(j) === 47) j++
    let k = j
    while (k < gt) {
      const ch = s.charCodeAt(k)
      if (!((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 54))) break
      k++
    }
    const name = s.slice(j, k).toLowerCase()
    out.push(BREAK_TAGS.has(name) ? (keepBreaks ? '\n' : ' ') : '')
    i = gt + 1
  }
  return finishText(decodeHtmlEntities(out.join('')), keepBreaks)
}

function finishText(s: string, keepBreaks: boolean): string {
  if (!keepBreaks) return collapseSpace(s)
  const lines = s.split(/\r\n|\r|\n/)
  const out: string[] = []
  for (const line of lines) {
    const t = collapseSpace(line)
    if (t) out.push(t)
  }
  return out.join('\n')
}

function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s
}

// ---------------------------------------------------------------------------
// HTML scanner: a small, forgiving tree builder
// ---------------------------------------------------------------------------

interface El {
  tag: string
  attrs: Record<string, string>
  children: Array<El | string>
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])
/** Content is raw text up to the matching close tag. */
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'noscript_'])
const BLOCK_CLOSES_P = new Set([
  'div', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'section', 'article', 'blockquote', 'pre', 'form',
  'hr', 'header', 'footer', 'nav', 'aside', 'main', 'figure', 'p',
])
/** Attributes kept; the rest are dropped to save memory. */
const KEPT_ATTRS = new Set([
  'itemprop', 'itemscope', 'itemtype', 'content', 'src', 'href', 'datetime', 'type', 'property', 'name',
  'hidden', 'aria-hidden', 'data-src', 'rel', 'id', 'class',
])
const MAX_ATTRS = 24
const MAX_ATTR_VALUE = 4000

interface ParsedHtml {
  root: El
  /** Raw text of every JSON-LD script block, in order. */
  jsonLd: string[]
  truncated: boolean
}

function isNameStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
}

function isNameChar(c: number): boolean {
  return isNameStart(c) || (c >= 48 && c <= 57) || c === 45 || c === 58 || c === 95 || c === 46
}

function lowerAscii(s: string): string {
  return s.toLowerCase()
}

/** Index of "</name" (case-insensitive) followed by space, '/', or '>', from `from`; -1 if none. */
function findRawTextEnd(html: string, name: string, from: number): number {
  const n = html.length
  const len = name.length
  let pos = from
  while (pos < n) {
    const lt = html.indexOf('</', pos)
    if (lt < 0) return -1
    if (lt + 2 + len <= n) {
      let match = true
      for (let k = 0; k < len; k++) {
        if ((html.charCodeAt(lt + 2 + k) | 32) !== name.charCodeAt(k)) {
          match = false
          break
        }
      }
      if (match) {
        const after = lt + 2 + len < n ? html.charCodeAt(lt + 2 + len) : 62
        if (after === 62 || after === 47 || isSpaceCode(after)) return lt
      }
    }
    pos = lt + 2
  }
  return -1
}

function parseHtml(html: string): ParsedHtml {
  const root: El = { tag: '#root', attrs: {}, children: [] }
  const stack: El[] = [root]
  const jsonLd: string[] = []
  let nodes = 0
  let truncated = false
  const n = html.length
  let i = 0

  const top = (): El => stack[stack.length - 1]
  const popTo = (name: string): void => {
    const floor = Math.max(1, stack.length - 64)
    for (let k = stack.length - 1; k >= floor; k--) {
      if (stack[k].tag === name) {
        stack.length = k
        return
      }
    }
  }

  // Text runs from `i`; `from` is where the search for the next '<' resumes, so a '<' that
  // starts no tag stays part of the text (and a page of '<' characters is one string).
  let from = 0
  let tokens = 0
  while (i < n) {
    // Text pieces and tags both count: a page of `a<!>a<!>` has no elements but a million pieces.
    if (++tokens > MAX_TOKENS) {
      truncated = true
      break
    }
    if (from < i) from = i
    const lt = html.indexOf('<', from)
    if (lt < 0) {
      top().children.push(html.slice(i))
      break
    }
    const c1 = lt + 1 < n ? html.charCodeAt(lt + 1) : 0
    if (c1 !== 33 && c1 !== 63 && c1 !== 47 && !isNameStart(c1)) {
      from = lt + 1
      continue
    }
    if (lt > i) top().children.push(html.slice(i, lt))
    if (c1 === 33 /* ! */) {
      if (html.startsWith('<!--', lt)) {
        const end = html.indexOf('-->', lt + 4)
        i = end < 0 ? n : end + 3
      } else {
        const end = html.indexOf('>', lt + 2)
        i = end < 0 ? n : end + 1
      }
      continue
    }
    if (c1 === 63 /* ? */) {
      const end = html.indexOf('>', lt + 2)
      i = end < 0 ? n : end + 1
      continue
    }
    if (c1 === 47 /* / */) {
      let k = lt + 2
      while (k < n && isNameChar(html.charCodeAt(k))) k++
      const name = lowerAscii(html.slice(lt + 2, k))
      const gt = html.indexOf('>', k)
      i = gt < 0 ? n : gt + 1
      if (name) popTo(name)
      else if (gt < 0) break
      continue
    }
    // Open tag: name, then attributes up to '>'.
    let k = lt + 1
    while (k < n && isNameChar(html.charCodeAt(k))) k++
    const tag = lowerAscii(html.slice(lt + 1, k))
    if (html.indexOf('>', k) < 0) {
      // No tag end anywhere after this point: the rest is text, and no later tag can end either.
      top().children.push(html.slice(lt))
      break
    }
    const attrs: Record<string, string> = {}
    let attrCount = 0
    let selfClose = false
    let closed = false
    while (k < n) {
      const c = html.charCodeAt(k)
      if (c === 62) {
        closed = true
        k++
        break
      }
      if (c === 47) {
        selfClose = html.charCodeAt(k + 1) === 62
        k++
        continue
      }
      if (isSpaceCode(c)) {
        k++
        continue
      }
      // Attribute name.
      const ns = k
      while (k < n) {
        const ch = html.charCodeAt(k)
        if (isSpaceCode(ch) || ch === 61 || ch === 62 || ch === 47) break
        k++
      }
      const attrName = lowerAscii(html.slice(ns, k))
      let value = ''
      let p = k
      while (p < n && isSpaceCode(html.charCodeAt(p))) p++
      if (p < n && html.charCodeAt(p) === 61) {
        p++
        while (p < n && isSpaceCode(html.charCodeAt(p))) p++
        const q = p < n ? html.charCodeAt(p) : 0
        if (q === 34 || q === 39) {
          const end = html.indexOf(q === 34 ? '"' : "'", p + 1)
          if (end < 0) {
            value = html.slice(p + 1)
            k = n
          } else {
            value = html.slice(p + 1, end)
            k = end + 1
          }
        } else {
          const vs = p
          while (p < n) {
            const ch = html.charCodeAt(p)
            if (isSpaceCode(ch) || ch === 62) break
            p++
          }
          value = html.slice(vs, p)
          k = p
        }
      }
      if (attrName && attrCount < MAX_ATTRS && KEPT_ATTRS.has(attrName) && !(attrName in attrs)) {
        attrs[attrName] = value.length > MAX_ATTR_VALUE ? value.slice(0, MAX_ATTR_VALUE) : value
        attrCount++
      }
    }
    if (!closed) {
      // A tag that never ends: everything left is not markup.
      top().children.push(html.slice(lt))
      break
    }
    i = k

    if (nodes >= MAX_NODES) {
      truncated = true
      break
    }
    nodes++

    // Implied end tags for the few cases that matter for text.
    if (tag === 'li' && top().tag === 'li') stack.pop()
    else if ((tag === 'dt' || tag === 'dd') && (top().tag === 'dt' || top().tag === 'dd')) stack.pop()
    else if ((tag === 'td' || tag === 'th') && (top().tag === 'td' || top().tag === 'th')) stack.pop()
    else if (tag === 'tr' && (top().tag === 'tr')) stack.pop()
    else if (top().tag === 'p' && BLOCK_CLOSES_P.has(tag)) stack.pop()

    const el: El = { tag, attrs, children: [] }
    top().children.push(el)

    if (RAW_TEXT_TAGS.has(tag) && !selfClose) {
      const end = findRawTextEnd(html, tag, i)
      const stop = end < 0 ? n : end
      if (tag === 'script') {
        const type = lowerAscii(attrs.type ?? '')
        if (type.indexOf('ld+json') >= 0) jsonLd.push(html.slice(i, stop))
      } else if (tag === 'title' || tag === 'textarea') {
        el.children.push(html.slice(i, Math.min(stop, i + 2000)))
      }
      if (end < 0) {
        i = n
      } else {
        const gt = html.indexOf('>', end)
        i = gt < 0 ? n : gt + 1
      }
      continue
    }

    if (VOID_TAGS.has(tag) || selfClose) continue
    if (stack.length < MAX_DEPTH) stack.push(el)
  }
  return { root, jsonLd, truncated }
}

// ---------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------

/**
 * One count of work for a whole parse. Every traversal of the page (the tree walks,
 * the text reading, the JSON-LD search, the microdata properties) draws on it, so no
 * page can make the reader do more than PARSE_BUDGET units of work: an element visit
 * costs one unit, and so does every child an expanded element has (text pieces
 * included, which is what a page of `a<!>a<!>` is made of). When it runs out the
 * traversals stop early, the caller keeps what it collected, and the result carries
 * a "page too complex" notice.
 */
interface Budget {
  left: number
  exhausted: boolean
}

/** Units of work allowed for one page. Real recipe pages use a few thousand. */
const PARSE_BUDGET = 400_000

/** Charges one unit. False (and `exhausted`) when none is left. */
function spend(b: Budget): boolean {
  if (b.left <= 0) {
    b.exhausted = true
    return false
  }
  b.left--
  return true
}

/**
 * Runs `fn` with at most `share` (0 to 1) of what is left, so one expensive part of a page
 * cannot use up the work that the parts after it need. What `fn` spends comes out of `b`;
 * if `fn` ran out of its share, `b` is marked exhausted so the page gets its notice.
 */
function withShare<T>(b: Budget, share: number, fn: (sub: Budget) => T): T {
  const sub: Budget = { left: Math.floor(b.left * share), exhausted: false }
  const start = sub.left
  const result = fn(sub)
  b.left -= start - sub.left
  if (sub.exhausted) b.exhausted = true
  return result
}

/** Charges up to `n` units and returns how many were granted; fewer than `n` marks the budget exhausted. */
function spendN(b: Budget, n: number): number {
  if (n <= 0) return 0
  if (b.left >= n) {
    b.left -= n
    return n
  }
  const granted = b.left > 0 ? b.left : 0
  b.left = 0
  b.exhausted = true
  return granted
}

/** Depth-first walk (parents before children, document order). Return false to skip a subtree. */
function walk(el: El, visit: (e: El) => boolean | void, budget: Budget): void {
  const stack: El[] = [el]
  while (stack.length > 0) {
    if (!spend(budget)) return
    const cur = stack.pop()!
    if (visit(cur) === false) continue
    // Every child is charged, strings included: they are looked at too.
    const allowed = spendN(budget, cur.children.length)
    for (let k = allowed - 1; k >= 0; k--) {
      const ch = cur.children[k]
      if (typeof ch !== 'string') stack.push(ch)
    }
  }
}

const SKIP_TEXT_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'canvas', 'select', 'button', 'head',
])
const CHROME_TAGS = new Set(['nav', 'footer', 'aside', 'form', 'dialog'])

/** Names (an id, or one token of a class) that are clearly a comment section. Nothing that merely contains "comment". */
const COMMENT_SECTION_NAMES = new Set([
  'comments', 'comment', 'comment-list', 'comments-area', 'comment-respond', 'comment-form', 'respond', 'disqus_thread',
])

/** A comment section: an id, or a class token, that is exactly one of COMMENT_SECTION_NAMES. */
function isCommentSection(e: El): boolean {
  if (e.tag === 'html' || e.tag === 'body') return false
  const id = e.attrs.id
  if (id && COMMENT_SECTION_NAMES.has(id.toLowerCase())) return true
  const cls = e.attrs.class
  if (!cls) return false
  for (const token of cls.toLowerCase().split(/\s+/, 12)) if (COMMENT_SECTION_NAMES.has(token)) return true
  return false
}

/** Text of an element. Block tags and <br> give line breaks when `lines` is true. */
function textOf(
  el: El,
  lines: boolean,
  skip: ReadonlySet<string> = SKIP_TEXT_TAGS,
  cap: number,
  budget: Budget,
  dropComments = false,
): string {
  const out: string[] = []
  let size = 0
  // Iterative walk with explicit "after" markers so block elements get a break on both sides.
  const stack: Array<El | string | null> = [el]
  while (stack.length > 0 && size < cap) {
    const cur = stack.pop()!
    if (cur === null) {
      out.push('\n')
      continue
    }
    if (typeof cur === 'string') {
      const piece = cur.length > cap - size ? cur.slice(0, Math.max(0, cap - size)) : cur
      out.push(piece)
      size += piece.length
      continue
    }
    if (!spend(budget)) break
    if (skip.has(cur.tag)) continue
    if (cur.attrs.hidden !== undefined || cur.attrs['aria-hidden'] === 'true') continue
    if (dropComments && cur !== el && isCommentSection(cur)) continue
    const isBlock = lines && BREAK_TAGS.has(cur.tag)
    if (cur.tag === 'br') {
      out.push(lines ? '\n' : ' ')
      continue
    }
    if (isBlock) stack.push(null)
    // Every child is charged; once the text cap is reached nothing more is read (the loop ends).
    const allowed = spendN(budget, cur.children.length)
    for (let k = allowed - 1; k >= 0; k--) stack.push(cur.children[k])
    if (isBlock) out.push('\n')
  }
  const raw = decodeHtmlEntities(out.join(''))
  return finishText(raw, lines)
}

function firstElement(root: El, pred: (e: El) => boolean, budget: Budget): El | null {
  let found: El | null = null
  walk(
    root,
    (e) => {
      if (found) return false
      if (pred(e)) {
        found = e
        return false
      }
    },
    budget,
  )
  return found
}

// ---------------------------------------------------------------------------
// Values: text, lists, durations, yields, images
// ---------------------------------------------------------------------------

/** A plain-text line from a JSON-LD value (string, number, or an object with text, name or @value). */
function valueText(v: unknown): string {
  if (typeof v === 'string') return stripTags(clip(v, MAX_LINE_CHARS * 4))
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>
    for (const key of ['text', 'name', '@value', 'description']) {
      const s = typeof o[key] === 'string' ? valueText(o[key]) : ''
      if (s) return s
    }
  }
  return ''
}

/** Tags a line that was already stripped and decoded, so it is not decoded a second time. No JSON value can carry this object. */
const DONE_MARK = {}
interface DoneLine {
  mark: object
  text: string
}

/** Flattens strings, arrays and objects into text lines, visiting a bounded number of values. */
function collectLines(v: unknown, keepBreaks: boolean, b: Budget, max = MAX_ITEMS + 1): string[] {
  const out: string[] = []
  const stack: unknown[] = [v]
  let visited = 0
  while (stack.length > 0 && out.length < max && visited < 5000) {
    const cur = stack.pop()
    visited++
    if (!spend(b)) break
    if (cur !== null && typeof cur === 'object' && (cur as DoneLine).mark === DONE_MARK) {
      out.push((cur as DoneLine).text)
    } else if (typeof cur === 'string') {
      const piece = clip(cur, MAX_LINE_CHARS * 20)
      // Stripping a string costs a unit per 64 characters.
      if (spendN(b, Math.ceil(piece.length / 64)) < Math.ceil(piece.length / 64)) break
      const t = stripTags(piece, keepBreaks)
      if (!t) continue
      if (keepBreaks && t.indexOf('\n') >= 0) {
        // Several lines in one string: keep their order, and do not strip or decode them again.
        const parts = t.split('\n')
        for (let k = parts.length - 1; k >= 0; k--) stack.push({ mark: DONE_MARK, text: parts[k] } as DoneLine)
      } else out.push(t)
    } else if (typeof cur === 'number') {
      if (Number.isFinite(cur)) out.push(String(cur))
    } else if (Array.isArray(cur)) {
      const take = spendN(b, Math.min(cur.length, 2000))
      for (let k = take - 1; k >= 0; k--) stack.push(cur[k])
    } else if (cur && typeof cur === 'object') {
      const o = cur as Record<string, unknown>
      if (o.itemListElement !== undefined) stack.push(o.itemListElement)
      else if (typeof o.text === 'string') stack.push(o.text)
      else if (typeof o.name === 'string' && o.description === undefined) stack.push(o.name)
      else if (typeof o.description === 'string') stack.push(o.description)
    }
  }
  return out
}

const STEP_NUMBER = /^(?:step\s*)?\d{1,2}\s*[.):-]\s+(?=\S)/i

function cleanStep(s: string): string {
  return collapseSpace(s.replace(STEP_NUMBER, ''))
}

function limitList(
  lines: string[],
  warnings: string[],
  label: string,
  state: { truncated: boolean },
  transform: (s: string) => string = collapseSpace,
): string[] {
  const out: string[] = []
  for (const raw of lines) {
    const s = clip(transform(raw), MAX_LINE_CHARS)
    if (s) out.push(s)
    if (out.length > MAX_ITEMS) break
  }
  if (out.length > MAX_ITEMS) {
    out.length = MAX_ITEMS
    state.truncated = true
    warnings.push(`This page has more than ${MAX_ITEMS} ${label}; only the first ${MAX_ITEMS} were kept.`)
  }
  return out
}

const ISO_DURATION = /^P(?:(\d{1,4}(?:[.,]\d{1,3})?)W)?(?:(\d{1,5}(?:[.,]\d{1,3})?)D)?(?:T(?:(\d{1,5}(?:[.,]\d{1,3})?)H)?(?:(\d{1,6}(?:[.,]\d{1,3})?)M)?(?:(\d{1,8}(?:[.,]\d{1,3})?)S)?)?$/
const MAX_MINUTES = 60 * 24 * 30

function num(s: string | undefined): number {
  return s ? parseFloat(s.replace(',', '.')) : 0
}

/** "PT1H30M" -> 90. Also reads "15 minutes" and plain numbers (minutes). undefined when it is not a time. */
export function isoDurationToMinutes(input: unknown): number | undefined {
  let value: unknown = input
  if (Array.isArray(value)) value = value[0]
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 && value <= MAX_MINUTES ? Math.round(value) : undefined
  }
  if (typeof value !== 'string') return undefined
  const s = collapseSpace(stripTags(value.slice(0, 80))).toUpperCase()
  if (!s) return undefined
  let minutes: number | undefined
  if (s.charCodeAt(0) === 80 /* P */ && s.length <= 40) {
    const m = ISO_DURATION.exec(s)
    if (m) {
      const total = num(m[1]) * 10080 + num(m[2]) * 1440 + num(m[3]) * 60 + num(m[4]) + num(m[5]) / 60
      minutes = total > 0 ? Math.round(total) : undefined
    }
  }
  if (minutes === undefined) {
    if (/^\d{1,5}$/.test(s)) minutes = parseInt(s, 10)
    else minutes = durationToMinutes(s)
  }
  return minutes !== undefined && minutes > 0 && minutes <= MAX_MINUTES ? minutes : undefined
}

/** recipeYield: string, number, or an array of them. "4" and "4 servings" -> the one with words. */
function yieldText(v: unknown): string | undefined {
  const candidates: string[] = []
  const items = Array.isArray(v) ? v.slice(0, 10) : [v]
  for (const item of items) {
    const t = valueText(item)
    if (t) candidates.push(clip(t, 100))
  }
  if (candidates.length === 0) return undefined
  const withWords = candidates.find((c) => /[a-z]/i.test(c) && /\d/.test(c))
  const chosen = withWords ?? candidates[0]
  // A bare number is servings.
  return /^\d+(?:[.,]\d+)?$/.test(chosen) ? `${chosen} servings` : chosen
}

function listOfStrings(v: unknown, splitCommas: boolean, b: Budget): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const lines = collectLines(v, false, b, 200)
  for (const line of lines) {
    const parts = splitCommas ? line.split(/[,;\n]/) : [line]
    for (const p of parts) {
      const t = clip(collapseSpace(p), 100)
      const key = t.toLowerCase()
      if (t && !seen.has(key)) {
        seen.add(key)
        out.push(t)
      }
      if (out.length >= MAX_TAGS) return out
    }
  }
  return out
}

/** Resolves a page-relative address against the page address. http(s) results only. */
export function resolveWebUrl(href: string, base: string): string | undefined {
  const h = collapseSpace(href.slice(0, 2048))
  if (!h) return undefined
  const lower = h.slice(0, 8).toLowerCase()
  if (lower.startsWith('http://') || lower.startsWith('https://')) return h
  const origin = /^(https?:)\/\/([^/?#]+)/i.exec(base)
  if (!origin) return undefined
  if (h.startsWith('//')) return `${origin[1].toLowerCase()}${h}`
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return undefined
  if (h.startsWith('/')) return `${origin[1].toLowerCase()}//${origin[2]}${h}`
  const afterOrigin = base.slice(origin[0].length)
  const pathEnd = afterOrigin.search(/[?#]/)
  const path = pathEnd < 0 ? afterOrigin : afterOrigin.slice(0, pathEnd)
  // "?q=1" keeps the page's path; "#x" keeps its path and query.
  if (h.startsWith('?')) return `${origin[1].toLowerCase()}//${origin[2]}${path || '/'}${h}`
  if (h.startsWith('#')) {
    const hashAt = afterOrigin.indexOf('#')
    return `${origin[1].toLowerCase()}//${origin[2]}${hashAt < 0 ? afterOrigin : afterOrigin.slice(0, hashAt)}${h}`
  }
  // Relative to the page's directory.
  const dir = path.slice(0, path.lastIndexOf('/') + 1) || '/'
  return `${origin[1].toLowerCase()}//${origin[2]}${dir}${h}`
}

function imageUrl(v: unknown, base: string, byId?: ReadonlyMap<string, Record<string, unknown>>): string | undefined {
  const stack: unknown[] = [v]
  let visited = 0
  while (stack.length > 0 && visited < 50) {
    const cur = stack.shift()
    visited++
    if (typeof cur === 'string') {
      const r = resolveWebUrl(decodeHtmlEntities(cur), base)
      if (r) return r
    } else if (Array.isArray(cur)) {
      for (const x of cur.slice(0, 20)) stack.push(x)
    } else if (cur && typeof cur === 'object') {
      const o = cur as Record<string, unknown>
      for (const key of ['url', 'contentUrl']) if (typeof o[key] === 'string') stack.push(o[key])
      // A reference to an ImageObject elsewhere in the same graph (Yoast does this).
      const ref = typeof o['@id'] === 'string' ? byId?.get(o['@id']) : undefined
      if (ref && ref !== o) stack.push(ref)
    }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

function repairJson(s: string): string {
  // Raw line breaks and tabs inside strings are invalid JSON but common in the wild.
  const out: string[] = []
  let inString = false
  let escaped = false
  let last = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (c === 92) escaped = true
      else if (c === 34) inString = false
      else if (c < 32) {
        out.push(s.slice(last, i), c === 10 ? '\\n' : ' ')
        last = i + 1
      }
    } else if (c === 34) inString = true
  }
  out.push(s.slice(last))
  return out.join('')
}

/** Greatest bracket nesting, ignoring brackets in strings. One linear pass. */
function jsonDepth(s: string): number {
  let depth = 0
  let max = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (c === 92) escaped = true
      else if (c === 34) inString = false
    } else if (c === 34) inString = true
    else if (c === 123 || c === 91) {
      depth++
      if (depth > max) {
        max = depth
        if (max > MAX_JSON_DEPTH) return max
      }
    } else if (c === 125 || c === 93) depth--
  }
  return max
}

function parseJsonBlock(raw: string): unknown {
  if (raw.length > MAX_JSON_CHARS) return undefined
  let s = raw.trim()
  if (s.startsWith('<!--')) s = s.slice(4)
  if (s.endsWith('-->')) s = s.slice(0, -3)
  s = s.trim()
  if (s.startsWith('//<![CDATA[')) s = s.slice(11)
  else if (s.startsWith('<![CDATA[')) s = s.slice(9)
  if (s.endsWith(']]>')) s = s.slice(0, -3)
  s = s.trim()
  if (s.endsWith('//')) s = s.slice(0, -2).trim()
  if (s.charCodeAt(0) !== 123 && s.charCodeAt(0) !== 91) return undefined
  if (jsonDepth(s) > MAX_JSON_DEPTH) return undefined
  try {
    return JSON.parse(s)
  } catch {
    // fall through to the repaired copy
  }
  try {
    return JSON.parse(repairJson(s))
  } catch {
    return undefined
  }
}

function typeIncludesRecipe(t: unknown): boolean {
  const check = (x: unknown): boolean => {
    if (typeof x !== 'string') return false
    const s = x.trim()
    const cut = Math.max(s.lastIndexOf('/'), s.lastIndexOf('#'))
    return (cut >= 0 ? s.slice(cut + 1) : s).toLowerCase() === 'recipe'
  }
  return Array.isArray(t) ? t.slice(0, 10).some(check) : check(t)
}

interface JsonSearch {
  recipes: Array<Record<string, unknown>>
  paywalled: boolean
  /** Objects that carry an @id, for references such as an image. */
  byId: Map<string, Record<string, unknown>>
}

/** Breadth-first search for Recipe objects in parsed JSON-LD, within a visit budget. */
function findRecipes(roots: unknown[], b: Budget): JsonSearch {
  const result: JsonSearch = { recipes: [], paywalled: false, byId: new Map() }
  const queue: Array<{ v: unknown; d: number }> = roots.map((v) => ({ v, d: 0 }))
  let visited = 0
  for (let head = 0; head < queue.length && visited < JSON_VISIT_BUDGET; head++) {
    const { v, d } = queue[head]
    visited++
    if (!spend(b)) break
    if (Array.isArray(v)) {
      if (d < 12) {
        const take = spendN(b, Math.min(v.length, 500))
        for (let k = 0; k < take; k++) queue.push({ v: v[k], d: d + 1 })
      }
      continue
    }
    if (!v || typeof v !== 'object') continue
    const o = v as Record<string, unknown>
    const free = o.isAccessibleForFree
    if (free === false || (typeof free === 'string' && free.toLowerCase() === 'false')) result.paywalled = true
    if (typeIncludesRecipe(o['@type'])) result.recipes.push(o)
    if (typeof o['@id'] === 'string' && result.byId.size < 2000 && !result.byId.has(o['@id']) && Object.keys(o).length > 1) {
      result.byId.set(o['@id'], o)
    }
    if (d >= 12) continue
    // Walk the graph, main entities and any nested objects, but not the recipe's own fields.
    const keys = Object.keys(o).slice(0, 60)
    spendN(b, keys.length)
    for (const key of keys) {
      if (key === 'recipeIngredient' || key === 'recipeInstructions' || key === 'ingredients') continue
      const child = o[key]
      if (child && typeof child === 'object') queue.push({ v: child, d: d + 1 })
    }
  }
  return result
}

interface Fields {
  title: string
  description: string
  ingredients: string[]
  steps: string[]
  servings?: string
  prepMinutes?: number
  cookMinutes?: number
  totalMinutes?: number
  keywords: string[]
  category: string[]
  cuisine: string[]
  imageUrl?: string
}

function fromJsonRecipe(o: Record<string, unknown>, base: string, byId: ReadonlyMap<string, Record<string, unknown>>, b: Budget): Fields {
  const ingredientSource = o.recipeIngredient ?? o.ingredients
  return {
    title: clip(valueText(o.name) || valueText(o.headline), 300),
    description: clip(stripTags(typeof o.description === 'string' ? clip(o.description, MAX_DESCRIPTION_CHARS * 4) : ''), MAX_DESCRIPTION_CHARS),
    ingredients: collectLines(ingredientSource, true, b),
    steps: collectLines(o.recipeInstructions, true, b),
    servings: yieldText(o.recipeYield ?? o.yield),
    prepMinutes: isoDurationToMinutes(o.prepTime),
    cookMinutes: isoDurationToMinutes(o.cookTime),
    totalMinutes: isoDurationToMinutes(o.totalTime),
    keywords: listOfStrings(o.keywords, true, b),
    category: listOfStrings(o.recipeCategory, true, b),
    cuisine: listOfStrings(o.recipeCuisine, true, b),
    imageUrl: imageUrl(o.image, base, byId),
  }
}

function completeness(f: Fields): number {
  return f.ingredients.length * 2 + f.steps.length * 2 + (f.title ? 1 : 0) + (f.servings ? 1 : 0)
}

function bestFields(candidates: Fields[]): Fields | null {
  let best: Fields | null = null
  let bestScore = 0
  for (const c of candidates) {
    const s = completeness(c)
    if (s > bestScore) {
      best = c
      bestScore = s
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Microdata
// ---------------------------------------------------------------------------

function itemTypeIsRecipe(t: string | undefined): boolean {
  if (!t) return false
  for (const part of t.split(/\s+/).slice(0, 5)) {
    const cut = Math.max(part.lastIndexOf('/'), part.lastIndexOf('#'))
    if ((cut >= 0 ? part.slice(cut + 1) : part).toLowerCase() === 'recipe') return true
  }
  return false
}

/**
 * Elements with an itemprop that belong to this scope (not to a nested itemscope).
 * Only the outermost element of each property name is kept: a property nested inside
 * another of the same name is part of its text, and reading both would walk the same
 * subtree again and again.
 */
function scopeProps(scope: El, budget: Budget): Array<{ el: El; names: string[] }> {
  const props: Array<{ el: El; names: string[] }> = []
  // Entries are elements to enter, or a list of names to leave (closing an element).
  const stack: Array<El | string[]> = []
  const open = new Map<string, number>()
  const first = spendN(budget, scope.children.length)
  for (let k = first - 1; k >= 0; k--) {
    const ch = scope.children[k]
    if (typeof ch !== 'string') stack.push(ch)
  }
  while (stack.length > 0 && props.length < MAX_PROPS) {
    const cur = stack.pop()!
    if (Array.isArray(cur)) {
      for (const n of cur) open.set(n, (open.get(n) ?? 1) - 1)
      continue
    }
    if (!spend(budget)) break
    const ip = cur.attrs.itemprop
    // A nested itemscope owns its own properties.
    const ownsScope = cur.attrs.itemscope !== undefined
    if (ip) {
      const names = ip.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5)
      const outer = names.filter((n) => (open.get(n) ?? 0) === 0)
      if (outer.length > 0) props.push({ el: cur, names: outer })
      if (!ownsScope && names.length > 0) {
        for (const n of names) open.set(n, (open.get(n) ?? 0) + 1)
        stack.push(names)
      }
    }
    if (ownsScope) continue
    const allowed = spendN(budget, cur.children.length)
    for (let k = allowed - 1; k >= 0; k--) {
      const ch = cur.children[k]
      if (typeof ch !== 'string') stack.push(ch)
    }
  }
  return props
}

function microValue(el: El, budget: Budget, lines = false): string {
  const t = el.tag
  if (t === 'meta') return collapseSpace(decodeHtmlEntities(el.attrs.content ?? ''))
  if (t === 'time' && el.attrs.datetime) return collapseSpace(el.attrs.datetime)
  if (el.attrs.content && !lines) return collapseSpace(decodeHtmlEntities(el.attrs.content))
  if (t === 'img' || t === 'source') return decodeHtmlEntities(el.attrs.src ?? el.attrs['data-src'] ?? '')
  if (t === 'link' || t === 'a') return decodeHtmlEntities(el.attrs.href ?? '')
  return textOf(el, lines, SKIP_TEXT_TAGS, 20_000, budget)
}

/** Steps held by a recipeInstructions element: a list, paragraphs, HowToSteps, or plain text. */
function microSteps(el: El, budget: Budget): string[] {
  const limit = MAX_ITEMS + 1
  const hasScope = firstElement(el, (e) => e !== el && e.attrs.itemscope !== undefined, budget)
  if (hasScope) {
    const steps: string[] = []
    walk(
      el,
      (e) => {
        if (e === el || steps.length >= limit) return
        const ip = (e.attrs.itemprop ?? '').toLowerCase()
        if (ip === 'text' || ip === 'step') {
          steps.push(textOf(e, false, SKIP_TEXT_TAGS, 5000, budget))
          return false
        }
      },
      budget,
    )
    if (steps.length === 0) {
      walk(
        el,
        (e) => {
          if (e === el || steps.length >= limit) return
          if (e.attrs.itemscope !== undefined) {
            const t = textOf(e, false, SKIP_TEXT_TAGS, 5000, budget)
            if (t) steps.push(t)
            return false
          }
        },
        budget,
      )
    }
    if (steps.length > 0) return steps
  }
  const items: string[] = []
  walk(
    el,
    (e) => {
      if (items.length >= limit) return false
      if (e.tag === 'li') {
        const t = textOf(e, false, SKIP_TEXT_TAGS, 5000, budget)
        if (t) items.push(t)
        return false
      }
    },
    budget,
  )
  if (items.length > 0) return items
  const paras: string[] = []
  walk(
    el,
    (e) => {
      if (paras.length >= limit) return false
      if (e !== el && e.tag === 'p') {
        const t = textOf(e, false, SKIP_TEXT_TAGS, 5000, budget)
        if (t) paras.push(t)
        return false
      }
    },
    budget,
  )
  if (paras.length > 0) return paras
  const text = textOf(el, true, SKIP_TEXT_TAGS, 50_000, budget)
  return text ? text.split('\n') : []
}

function fromMicrodata(scope: El, base: string, budget: Budget): Fields {
  const props = scopeProps(scope, budget)
  const first = (...names: string[]): El | undefined => {
    for (const name of names) {
      const hit = props.find((p) => p.names.indexOf(name) >= 0)
      if (hit) return hit.el
    }
    return undefined
  }
  const all = (...names: string[]): El[] =>
    props
      .filter((p) => names.some((n) => p.names.indexOf(n) >= 0))
      .slice(0, MAX_LIST_PROPS)
      .map((p) => p.el)

  const raw = (...names: string[]): string => {
    const el = first(...names)
    return el ? microValue(el, budget) : ''
  }
  const imgEl = first('image')
  const nameEl = first('name')
  const descEl = first('description')
  const yieldEl = first('recipeyield', 'yield')
  const list = (name: string): string[] => listOfStrings(all(name).map((e) => microValue(e, budget)), true, budget)
  // Single values first: they are cheap, and a page that runs out of budget should still keep its title.
  const title = clip(nameEl ? textOf(nameEl, false, SKIP_TEXT_TAGS, 2000, budget) || microValue(nameEl, budget) : '', 300)
  const description = clip(descEl ? microValue(descEl, budget) : '', MAX_DESCRIPTION_CHARS)
  const servings = yieldEl ? yieldText(microValue(yieldEl, budget)) : undefined
  const prepMinutes = isoDurationToMinutes(raw('preptime'))
  const cookMinutes = isoDurationToMinutes(raw('cooktime'))
  const totalMinutes = isoDurationToMinutes(raw('totaltime'))
  const keywords = list('keywords')
  const category = list('recipecategory')
  const cuisine = list('recipecuisine')
  const image = imgEl ? imageUrl(microValue(imgEl, budget), base) : undefined

  const ingredients: string[] = withShare(budget, 0.4, (sub) => {
    const out: string[] = []
    for (const el of all('recipeingredient', 'ingredients')) {
      if (sub.exhausted) break
      // A wrapper (a list) holds several; a leaf holds one.
      const lis: El[] = []
      walk(
        el,
        (e) => {
          if (lis.length > MAX_ITEMS) return false
          if (e !== el && e.tag === 'li') {
            lis.push(e)
            return false
          }
        },
        sub,
      )
      if (lis.length > 0) for (const li of lis) out.push(textOf(li, false, SKIP_TEXT_TAGS, 2000, sub))
      else out.push(microValue(el, sub))
      if (out.length > MAX_ITEMS + 1) break
    }
    return out
  })

  const steps: string[] = withShare(budget, 0.6, (sub) => {
    const out: string[] = []
    for (const el of all('recipeinstructions', 'instructions')) {
      if (sub.exhausted) break
      for (const st of microSteps(el, sub)) out.push(st)
      if (out.length > MAX_ITEMS + 1) break
    }
    return out
  })

  return {
    title,
    description,
    ingredients: ingredients.filter(Boolean),
    steps: steps.filter(Boolean),
    servings,
    prepMinutes,
    cookMinutes,
    totalMinutes,
    keywords,
    category,
    cuisine,
    imageUrl: image,
  }
}

// ---------------------------------------------------------------------------
// Readable text fallback and page classification
// ---------------------------------------------------------------------------

function metaContent(root: El, key: string, b: Budget): string {
  const hit = firstElement(
    root,
    (e) => e.tag === 'meta' && (e.attrs.property === key || e.attrs.name === key) && !!e.attrs.content,
    b,
  )
  return hit ? collapseSpace(decodeHtmlEntities(hit.attrs.content)) : ''
}

/** "Best Chili | Some Site" -> "Best Chili". */
function trimSiteName(title: string): string {
  const seps = [' | ', ' – ', ' — ', ' - ', ' :: ', ' » ']
  let cut = title.length
  for (const sep of seps) {
    const at = title.indexOf(sep)
    if (at > 3 && at < cut) cut = at
  }
  return title.slice(0, cut).trim()
}

function pageTitle(root: El, scope: El, b: Budget): string {
  const h1 = firstElement(scope, (e) => e.tag === 'h1', b) ?? firstElement(root, (e) => e.tag === 'h1', b)
  const h1Text = h1 ? textOf(h1, false, SKIP_TEXT_TAGS, 1000, b) : ''
  if (h1Text.length >= 3 && h1Text.length <= 150) return h1Text
  const og = metaContent(root, 'og:title', b)
  if (og) return clip(trimSiteName(og), 300)
  const t = firstElement(root, (e) => e.tag === 'title', b)
  const tt = t && typeof t.children[0] === 'string' ? collapseSpace(decodeHtmlEntities(t.children[0])) : ''
  return clip(trimSiteName(tt), 300)
}

/** The element holding the page's main content, or the body. */
function mainScope(root: El, b: Budget): El {
  const body = firstElement(root, (e) => e.tag === 'body', b) ?? root
  // <article> is the post itself; <main> can also hold comments and related posts.
  for (const tag of ['article', 'main']) {
    const candidate = firstElement(body, (e) => e.tag === tag, b)
    if (candidate && textOf(candidate, false, new Set(['script', 'style']), 3000, b).length >= 200) return candidate
  }
  return body
}

function visibleTextLength(root: El, b: Budget): number {
  const body = firstElement(root, (e) => e.tag === 'body', b) ?? root
  return textOf(body, false, SKIP_TEXT_TAGS, 20_000, b).length
}

const PAYWALL_PHRASES = [
  'subscribe to continue', 'subscribers only', 'already a subscriber', 'sign in to continue reading',
  'log in to continue reading', 'to continue reading', 'for subscribers', 'unlock this article',
  'unlock this recipe', 'subscribe to read', 'become a member to', 'start your free trial to',
  'subscribe now to read', 'create a free account to continue', 'register to continue',
]

function looksPaywalled(text: string): boolean {
  const lower = text.slice(0, 200_000).toLowerCase()
  for (const p of PAYWALL_PHRASES) if (lower.indexOf(p) >= 0) return true
  return false
}

function hasPasswordField(root: El, b: Budget): boolean {
  return !!firstElement(root, (e) => e.tag === 'input' && (e.attrs.type ?? '').toLowerCase() === 'password', b)
}

/** Why a page with no recipe could not be read: a sign-in wall, a paywall, or simply no recipe. */
function classifyNoRecipe(root: El, paywalledJson: boolean, b: Budget): WebExtractErrorCode {
  const textLen = visibleTextLength(root, b)
  if (hasPasswordField(root, b) && textLen < 4000) return 'needs_login'
  const body = firstElement(root, (e) => e.tag === 'body', b) ?? root
  const text = textOf(body, false, SKIP_TEXT_TAGS, 60_000, b)
  if (paywalledJson || looksPaywalled(text)) return 'paywall'
  return 'not_a_recipe'
}

function fromText(root: El, truncatedPage: boolean, b: Budget): Fields & { truncated: boolean; warnings: string[] } | null {
  const scope = mainScope(root, b)
  const skip = new Set<string>([...SKIP_TEXT_TAGS, ...CHROME_TAGS])
  const text = clip(textOf(scope, true, skip, MAX_FALLBACK_TEXT * 2, b, true), MAX_FALLBACK_TEXT)
  if (!text) return null
  const parsed = parseRecipeText(text)
  if (parsed.ingredients.length < 2 || parsed.steps.length < 1) return null
  const forced = pageTitle(root, scope, b)
  const title = forced || parsed.title
  const mins = (s: string | undefined): number | undefined => (s ? durationToMinutes(s) : undefined)
  const description = metaContent(root, 'og:description', b) || metaContent(root, 'description', b)
  return {
    title: clip(title, 300),
    description: clip(description, MAX_DESCRIPTION_CHARS),
    ingredients: parsed.ingredients,
    steps: parsed.steps,
    servings: parsed.servings,
    prepMinutes: mins(parsed.prepTime),
    cookMinutes: mins(parsed.cookTime),
    totalMinutes: mins(parsed.totalTime),
    keywords: [],
    category: [],
    cuisine: [],
    imageUrl: undefined,
    truncated: parsed.truncated || truncatedPage,
    warnings: parsed.warnings,
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Reads a recipe from the HTML of a web page. `url` is the address the page came
 * from: it becomes `sourceUrl` and resolves a relative image address. Never throws.
 */
export function extractRecipeFromHtml(html: string, url: string): WebExtractResult {
  try {
    if (typeof html !== 'string' || html.length === 0) return fail('not_a_recipe')
    if (html.length > MAX_HTML_CHARS) return fail('too_large')
    return extractUnsafe(html, typeof url === 'string' ? url : '')
  } catch {
    return fail('not_a_recipe')
  }
}

function extractUnsafe(html: string, url: string): WebExtractResult {
  const page = parseHtml(html)
  // One budget for everything read after parsing; see Budget.
  const budget: Budget = { left: PARSE_BUDGET, exhausted: false }
  const warnings: string[] = []
  if (page.truncated) warnings.push('This page is very large, so only part of it was read.')
  const state = { truncated: page.truncated }

  const finish = (f: Fields, source: WebRecipeDraft['source'], extraWarnings: string[] = []): WebExtractResult => {
    const w = [...warnings, ...extraWarnings]
    if (budget.exhausted) w.push(TOO_COMPLEX_WARNING)
    const ingredients = limitList(f.ingredients, w, 'ingredients', state)
    const steps = limitList(f.steps, w, 'steps', state, cleanStep)
    if (ingredients.length === 0) w.push('No ingredients were found on the page.')
    if (steps.length === 0) w.push('No steps were found on the page.')
    return {
      title: f.title,
      description: f.description,
      ingredients,
      steps,
      servings: f.servings,
      prepMinutes: f.prepMinutes,
      cookMinutes: f.cookMinutes,
      totalMinutes: f.totalMinutes,
      keywords: f.keywords,
      category: f.category,
      cuisine: f.cuisine,
      imageUrl: f.imageUrl,
      sourceUrl: url,
      source,
      warnings: w,
      truncated: state.truncated,
    }
  }

  // 1. JSON-LD.
  const parsedBlocks: unknown[] = []
  for (const block of page.jsonLd.slice(0, 50)) {
    const v = parseJsonBlock(block)
    if (v !== undefined) parsedBlocks.push(v)
  }
  const found = findRecipes(parsedBlocks, budget)
  const jsonFields = bestFields(found.recipes.slice(0, 20).map((r) => fromJsonRecipe(r, url, found.byId, budget)))
  const paywallWarning = found.paywalled ? ['This page may be behind a paywall, so the recipe may be incomplete.'] : []
  if (jsonFields && (jsonFields.ingredients.length > 0 || jsonFields.steps.length > 0)) {
    return finish(jsonFields, 'json-ld', paywallWarning)
  }

  // 2. Microdata.
  const scopes: El[] = []
  walk(
    page.root,
    (e) => {
      if (scopes.length < 20 && e.attrs.itemscope !== undefined && itemTypeIsRecipe(e.attrs.itemtype)) scopes.push(e)
    },
    budget,
  )
  const microFields = bestFields(scopes.map((s) => fromMicrodata(s, url, budget)))
  if (microFields && (microFields.ingredients.length > 0 || microFields.steps.length > 0)) {
    return finish(microFields, 'microdata', paywallWarning)
  }

  // 3. Readable text.
  const text = fromText(page.root, page.truncated, budget)
  if (text) {
    state.truncated = state.truncated || text.truncated
    return finish(text, 'text', [
      'No structured recipe data was found, so the recipe was read from the page text. Check it carefully.',
      ...text.warnings,
      ...paywallWarning,
    ])
  }

  const why = classifyNoRecipe(page.root, found.paywalled, budget)
  if (budget.exhausted && why === 'not_a_recipe') {
    return { error: 'not_a_recipe', message: 'That page is too complex to read, so no recipe could be found on it.' }
  }
  return fail(why)
}

const TOO_COMPLEX_WARNING = 'This page is too complex to read completely, so some of the recipe may be missing.'
