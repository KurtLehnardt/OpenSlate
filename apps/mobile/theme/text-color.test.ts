/**
 * Guard: no Text or TextInput that renders with no color.
 *
 * React Native paints a Text or TextInput black when nothing sets `color`.
 * That is invisible on the Dark theme (and on Auto at night). Every Text and
 * TextInput in app/ and components/ must resolve a color: an inline style with
 * `color`, a StyleSheet entry with `color`, or an enclosing Text that has one.
 * Fix a failure by adding `color: colors.textPrimary` (or the right token) to
 * the style.
 *
 * It is a static check (theme/text-color-scan.ts): there is no React test
 * renderer in this repo, and rendering whole screens needs the router and the
 * database. Styles handed in from outside the file are listed separately and
 * must stay below a small ceiling.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findColorlessText } from './text-color-scan'

const ROOT = join(import.meta.dirname, '..')

function tsxFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true })
    .filter((rel) => rel.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(rel))
    .map((rel) => join(ROOT, dir, rel))
}

describe('Text and TextInput always resolve a color', () => {
  const files = [...tsxFiles('app'), ...tsxFiles('components')]
  const sites: string[] = []
  const unresolved: string[] = []
  for (const file of files) {
    const rel = relative(ROOT, file).split(sep).join('/')
    const r = findColorlessText(readFileSync(file, 'utf8'))
    for (const s of r.sites) sites.push(`${rel}:${s.line} <${s.tag}> ${s.reason}`)
    for (const s of r.unresolved) unresolved.push(`${rel}:${s.line} <${s.tag}>`)
  }

  it('scans a real number of files', () => {
    expect(files.length).toBeGreaterThan(40)
  })

  it('no Text or TextInput is left without a color', () => {
    expect(sites, 'add `color: colors.textPrimary` (or the right token) to the style').toEqual([])
  })

  it('styles passed in from outside the file stay rare (reviewed by hand)', () => {
    expect(unresolved).toEqual([])
  })
})

describe('the scanner', () => {
  const scan = (src: string) => findColorlessText(src).sites.map((s) => `${s.tag}:${s.reason}`)

  it('flags a Text with no style, or a style without color', () => {
    expect(scan(`const A = () => <Text>hi</Text>`)).toEqual(['Text:no style prop'])
    expect(scan(`const A = () => <Text style={styles.a}>hi</Text>
      const styles = StyleSheet.create({ a: { fontSize: 1 } })`)).toEqual(['Text:style has no color'])
    expect(scan(`const A = () => <TextInput style={[styles.a, { backgroundColor: c }]} />
      const makeStyles = (c) => StyleSheet.create({ a: { padding: 1 } })`)).toEqual(['TextInput:style has no color'])
  })

  it('accepts a color from a StyleSheet entry, an inline style, shorthand, or a local variable', () => {
    expect(scan(`<Text style={styles.a}>x</Text>
      const styles = StyleSheet.create({ a: { fontSize: 1, color: c.textPrimary } })`)).toEqual([])
    expect(scan(`<Text style={[styles.a, { color: c.x }]}>x</Text>
      const styles = StyleSheet.create({ a: { fontSize: 1 } })`)).toEqual([])
    expect(scan(`<Text style={[styles.a, { color }]}>x</Text>
      const styles = StyleSheet.create({ a: { fontSize: 1 } })`)).toEqual([])
    expect(scan(`const field = [styles.a, { color: c.textPrimary }]
      <TextInput style={field} />
      const styles = StyleSheet.create({ a: { fontSize: 1 } })`)).toEqual([])
  })

  it('accepts a Text nested in a Text that has a color, but not one nested in a colorless Text', () => {
    expect(scan(`<Text style={{ color: c }}>a <Text style={{ fontWeight: '700' }}>b</Text></Text>`)).toEqual([])
    expect(scan(`<Text>a <Text style={{ color: c }}>b</Text></Text>`)).toEqual(['Text:no style prop'])
  })

  it('does not treat generics or type positions as elements', () => {
    expect(scan(`const r = useRef<TextInput>(null); type T = React.RefObject<View | TextInput | null>`)).toEqual([])
  })

  it('reports a style that comes from outside the file separately', () => {
    const r = findColorlessText(`const A = ({ style }) => <Text style={style}>x</Text>`)
    expect(r.sites).toEqual([])
    expect(r.unresolved).toHaveLength(1)
  })

  it('reads a multi-line tag with arrow functions and strings in its props', () => {
    expect(scan(`<TextInput
        value={v}
        onChangeText={(t) => set(t.replace(/\\D/g, ''))}
        placeholder="a > b"
        style={{ color: c.textPrimary }}
      />`)).toEqual([])
  })
})

/**
 * Placeholder text must use a placeholder token: `colors.placeholder` (4.5:1 on every input
 * surface in every theme) or `colors.placeholderOnDark` (inputs drawn over a dark scrim, such
 * as the photo viewer caption). See contrast.test.ts. `textTertiary` is only 3:1 and is for
 * hints and icons. A TextInput with a `placeholder` and no `placeholderTextColor` gets the
 * platform grey (about 1.7:1), so that fails too.
 */
const PLACEHOLDER_TOKENS = ['colors.placeholder', 'colors.placeholderOnDark']

/** The source of every `<TextInput ...>` opening tag, including multi-line ones. */
export function textInputTags(src: string): string[] {
  const tags: string[] = []
  for (const m of src.matchAll(/<TextInput\b/g)) {
    let depth = 0
    let quote: string | null = null
    let i = m.index! + m[0].length
    for (; i < src.length; i++) {
      const c = src[i]
      if (quote) {
        if (c === quote) quote = null
      } else if (c === '"' || c === "'" || c === '`') quote = c
      else if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0 && src[i - 1] !== '=') break
    }
    tags.push(src.slice(m.index!, i + 1))
  }
  return tags
}

/** Problems with placeholder colors in a source file; empty when it is fine. */
export function findBadPlaceholders(src: string): string[] {
  const problems: string[] = []
  // Any element: the value must be one of the tokens, in braces (string forms are literals).
  for (const m of src.matchAll(/placeholderTextColor=(\{[^}]*\}|"[^"]*"|'[^']*')/g)) {
    const raw = m[1].trim()
    const inner = raw.startsWith('{') ? raw.slice(1, -1).trim() : raw
    if (!PLACEHOLDER_TOKENS.includes(inner)) problems.push(`placeholderTextColor=${raw}`)
  }
  // TextInput: a placeholder needs a color of its own.
  for (const tag of textInputTags(src)) {
    if (/\bplaceholder=/.test(tag) && !/\bplaceholderTextColor=/.test(tag)) {
      problems.push(`<TextInput> has placeholder but no placeholderTextColor: ${tag.replace(/\s+/g, ' ').slice(0, 80)}`)
    }
  }
  return problems
}

describe('placeholderTextColor uses the placeholder token', () => {
  const files = [...tsxFiles('app'), ...tsxFiles('components')].map((f) => ({
    rel: relative(ROOT, f).split(sep).join('/'),
    src: readFileSync(f, 'utf8'),
  }))

  it('scans a real number of TextInputs', () => {
    expect(files.reduce((n, f) => n + textInputTags(f.src).length, 0)).toBeGreaterThan(30)
  })

  it('every placeholder has a token color', () => {
    const offenders = files.flatMap((f) => findBadPlaceholders(f.src).map((v) => `${f.rel}: ${v}`))
    expect(offenders, 'use `placeholderTextColor={colors.placeholder}`').toEqual([])
  })

  it('the matcher accepts the tokens', () => {
    expect(findBadPlaceholders(`<TextInput placeholder="x" placeholderTextColor={colors.placeholder} />`)).toEqual([])
    expect(findBadPlaceholders(`<TextInput placeholder="x" placeholderTextColor={ colors.placeholderOnDark } />`)).toEqual([])
    expect(findBadPlaceholders(`<TextInput value={v} />`)).toEqual([])
  })

  it('the matcher flags other tokens, literals and string attributes', () => {
    expect(findBadPlaceholders(`<TextInput placeholderTextColor={colors.textTertiary} />`)).toEqual([
      'placeholderTextColor={colors.textTertiary}',
    ])
    expect(findBadPlaceholders(`<TextInput\n  placeholderTextColor={ '#999' }\n/>`)).toEqual(["placeholderTextColor={ '#999' }"])
    expect(findBadPlaceholders(`<TextInput placeholderTextColor="#999" />`)).toEqual(['placeholderTextColor="#999"'])
    expect(findBadPlaceholders(`<TextInput placeholderTextColor='gray' />`)).toEqual(["placeholderTextColor='gray'"])
  })

  it('the matcher flags a placeholder with no color, on one line or many', () => {
    expect(findBadPlaceholders(`<TextInput placeholder="x" />`)).toHaveLength(1)
    expect(
      findBadPlaceholders(`<TextInput
        style={styles.textInput}
        onChangeText={(t) => set(t)}
        placeholder="Event title"
        accessibilityLabel="Event title"
      />`),
    ).toHaveLength(1)
    expect(findBadPlaceholders(`<TextInput\n placeholder={'a > b'}\n/>`)).toHaveLength(1)
  })
})
