/**
 * Joins the text of several photographed pages of one recipe, in page order (issue #532). Pure.
 *
 * A cookbook prints the same line at the edge of every page (the name of the book or chapter) next to
 * a page number. Between two pages such a line would become a step or an ingredient, so it is left out,
 * but only where the pages prove it to each other:
 *   - a page number counts when the numbers of two pages are as far apart as the pages are,
 *   - a line without a number counts when two pages carry it at the same edge and it looks like a title.
 * A line that can be an ingredient or a section heading always stays. What was left out is returned, so
 * the screen can say so.
 */
import {
  LABEL_START_RE,
  cleanLine,
  cleanTitle,
  endsTerminal,
  headingOf,
  looksLikeIngredient,
  looksLikeTitle,
  stripBullet,
  wordCount,
} from './text'

export interface JoinedPages {
  /** The text of each page without the lines that were left out, in page order. */
  pages: string[]
  /** The lines that were left out, as they stood on the pages. */
  dropped: string[]
}

type Edge = 'top' | 'bottom'

interface EdgeLine {
  page: number
  /** Index of the line in the page. */
  at: number
  edge: Edge
  raw: string
  /** The line without its page number, in lower case with letters and digits only. */
  key: string
  /** The words of the line without its page number. */
  words: string
  /** The page number at the start or the end of the line, if there is one. */
  number: number | null
}

/** Lines at each edge of a page that can be a running head or foot: a head and a number can be two lines. */
const EDGE_LINES = 2
/** A smaller number can be a step or an amount. */
const SMALLEST_PAGE_NUMBER = 10

const CONTINUED = /^[-(\s]*(?:recipe\s+)?(?:continued|cont\.?|cont'd)(?:\s+(?:on|from|overleaf|next)\b.{0,30})?[-).\s]*$/i
const CONTINUED_END = /\s*[-,(]?\s*\(?(?:continued|cont\.?|cont'd)\)?\s*$/i

const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u00C0-\u1FFF\u3040-\uD7FF]+/g, '')

function edgeLine(page: number, at: number, edge: Edge, raw: string): EdgeLine {
  const text = cleanLine(raw).replace(/^[-|.\s]+/, '')
  const plain = text.replace(/[-|.\s]+$/, '')
  const alone = plain.match(/^(?:page\s+|p\.?\s*)?(\d{1,4})$/i)
  const first = plain.match(/^(\d{1,4})\s+(\D+)$/)
  const last = plain.match(/^(\D+?)[\s|-]+(\d{1,4})$/)
  const number = alone ?? first ?? last
  const words = alone ? '' : first ? first[2] : last ? last[1] : text
  const value = number ? Number(first ? first[1] : last && !alone ? last[2] : number[1]) : null
  return { page, at, edge, raw: raw.trim(), key: keyOf(words), words: words.trim(), number: value }
}

function edgesOf(page: number, lines: readonly string[]): EdgeLine[] {
  const filled: number[] = []
  lines.forEach((l, i) => {
    if (l.trim() !== '') filled.push(i)
  })
  // A page with very few lines has no edges: every line may matter.
  const n = Math.min(EDGE_LINES, Math.floor(filled.length / 2))
  if (n === 0) return []
  return [
    ...filled.slice(0, n).map((i) => edgeLine(page, i, 'top', lines[i])),
    ...filled.slice(-n).map((i) => edgeLine(page, i, 'bottom', lines[i])),
  ]
}

/** The numbers of two lines are page numbers: as far apart as the pages (or twice, for photos of double pages). */
function numbersMatch(a: EdgeLine, b: EdgeLine): boolean {
  if (a.number === null || b.number === null) return false
  // "Serves 12" and "Bake time 40" end in a number of the recipe.
  if (LABEL_START_RE.test(a.words) || LABEL_START_RE.test(b.words)) return false
  if (Math.min(a.number, b.number) < SMALLEST_PAGE_NUMBER) return false
  const pages = b.page - a.page
  const apart = b.number - a.number
  return apart === pages || apart === pages * 2
}

/** "12 eggs" looks like a page number and a head, so words in lower case after a number stay. */
function canBeFood(e: EdgeLine): boolean {
  return e.key !== '' && (/^[a-z]/.test(e.words) || looksLikeIngredient(stripBullet(e.words)))
}

/** A repeated line without a number: only one that is set like a title, and never food or a section heading. */
function looksLikeRunningHead(words: string): boolean {
  if (headingOf(words) || looksLikeIngredient(stripBullet(words)) || !looksLikeTitle(words)) return false
  if (/[.!?,;:]$/.test(words)) return false
  const capitals = !/[a-z]/.test(words)
  const titled = words.split(' ').every((w) => /^(?:[^a-z]|(?:of|the|and|for|with|from|in|on|a|an|to)$)/.test(w))
  return wordCount(words) >= 2 && (capitals || titled)
}

/** Joins pages. One page comes back as it is. */
export function joinRecipePages(texts: readonly string[]): JoinedPages {
  const pages = texts.map((t) => t.replace(/\r\n?/g, '\n').split('\n'))
  if (pages.length < 2) return { pages: [...texts], dropped: [] }

  const edges = pages.flatMap((lines, p) => edgesOf(p, lines))
  const drop = new Map<EdgeLine, string | null>()
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]
      const b = edges[j]
      if (a.page === b.page) continue
      // The number may change sides or edges from page to page; the words must then be the same.
      if (numbersMatch(a, b) && (a.key === b.key || a.key === '' || b.key === '')) {
        if (!canBeFood(a)) drop.set(a, null)
        if (!canBeFood(b)) drop.set(b, null)
      } else if (a.edge === b.edge && a.key !== '' && a.key === b.key && a.number === null && b.number === null && looksLikeRunningHead(a.words)) {
        drop.set(b, null)
        // Without a number the first one can be the name of the recipe, so it stays. At the foot it is no name.
        if (a.edge === 'bottom') drop.set(a, null)
      }
    }
  }

  // "Carrot soup, continued" at the top of a later page, or "continued on page 12" at an edge.
  const names = new Set(edges.filter((e) => e.page === 0).map((e) => e.key))
  for (const e of edges) {
    if (CONTINUED.test(e.raw)) drop.set(e, null)
    else if (e.page > 0 && e.edge === 'top' && CONTINUED_END.test(e.raw) && names.has(keyOf(e.raw.replace(CONTINUED_END, '')))) drop.set(e, null)
  }

  // The head of the first page can be the only place with the name of the recipe: then it stays, without its number.
  const firstLines = edges.filter((e) => e.page === 0 && e.edge === 'top')
  for (const e of firstLines) {
    if (!drop.has(e) || e.key === '') continue
    const next = pages[0].slice(e.at + 1).find((l, k) => l.trim() !== '' && !firstLines.some((x) => x.at === e.at + 1 + k && drop.has(x)))
    const text = next ? cleanLine(next) : ''
    if (!looksLikeTitle(text) || looksLikeIngredient(stripBullet(text))) drop.set(e, cleanTitle(e.words))
  }

  const dropped: string[] = []
  for (const [e, instead] of drop) {
    if (instead === null) dropped.push(e.raw)
    pages[e.page][e.at] = instead ?? ''
  }
  return { pages: pages.map((lines) => lines.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd()), dropped }
}

/**
 * Puts one page below the other. A sentence that runs over the page break stays one sentence. A blank
 * line is used only when the pages have blank lines themselves: the parser reads a text with blank
 * lines as one step per paragraph.
 */
export function appendPageText(before: string, page: string): string {
  const a = before.trimEnd()
  const b = page.replace(/^(?:[ \t]*\n)+/, '')
  if (a === '' || b.trim() === '') return a === '' ? b : a
  const lastLine = a.slice(a.lastIndexOf('\n') + 1).trim()
  const runsOn = !endsTerminal(lastLine) && /^[a-z\u00E0-\u00FF(]/.test(b.trimStart())
  const paragraphs = /\n[ \t]*\n/.test(a) || /\n[ \t]*\n/.test(b)
  return `${a}${paragraphs && !runsOn ? '\n\n' : '\n'}${b}`
}
