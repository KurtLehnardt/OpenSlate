/**
 * Every time the app shows must go through the shared helpers in lib/dates.ts
 * (formatTime, formatHour, formatHHmm, formatTimeRange, formatDateTime,
 * timeOptions5Min), reached through hooks/useTimeFormat.ts, so the 12-hour /
 * 24-hour / Automatic setting applies everywhere and screens re-render when it
 * changes. A screen that builds "3:30 PM" itself, or asks Intl or
 * toLocaleTimeString for a time, would ignore the setting.
 *
 * This scans every source file under apps/mobile (tests, node_modules, ios,
 * android and dist excluded; comments stripped) for the usual ways of
 * formatting a time by hand. The scanner is a pure function over a map of path
 * to text, so the mutation tests below prove it fails on each pattern.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const SKIPPED_DIRS = new Set(['node_modules', 'ios', 'android', 'dist', '.expo'])
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const TEST_FILE = /\.test\.(ts|tsx)$/

/**
 * The only files allowed to format a time. lib/dates.ts IS the helper.
 * lib/wallclock.ts reads hour and minute fields out of Intl to convert
 * between zones; it never produces text for people.
 */
const ALLOWED = new Set(['lib/dates.ts', 'lib/wallclock.ts'])

type Files = Record<string, string>

interface Rule {
  name: string
  pattern: RegExp | ((code: string) => boolean)
  /** Files exempt from this rule only, each with a reason. */
  allow?: Record<string, string>
}

const RULES: Rule[] = [
  { name: "hour: 'numeric' | '2-digit' (Intl hour field)", pattern: /\bhour\s*:\s*['"`](?:numeric|2-digit)['"`]/ },
  { name: 'hour12 / hourCycle option', pattern: /\b(?:hour12|hourCycle)\b/ },
  { name: 'timeStyle option', pattern: /\btimeStyle\b/ },
  { name: "'h:mm' / 'hh:mm' / 'HH:mm' format string", pattern: /[(,=:]\s*['"`](?:h{1,2}|H{1,2}):mm(?::ss)?(?:\s*a)?['"`]/ },
  { name: 'toLocaleTimeString', pattern: /\btoLocaleTimeString\b/ },
  { name: 'toTimeString', pattern: /\btoTimeString\b/ },
  {
    // A Date's toLocaleString() is date and time, with or without a locale. Numbers also have one, so
    // the files that format numbers are listed; a new number use needs an entry here.
    name: 'toLocaleString (a Date prints its time; use formatDateTime)',
    pattern: /\.toLocaleString\(/,
    allow: {
      'lib/photo-import.ts': 'formats a count of photos (a number)',
      'lib/photo-albums.ts': 'formats a count of photos (a number)',
    },
  },
  { name: 'toLocaleDateString with hour/minute options', pattern: /\.toLocaleDateString\([^)]*\b(?:hour|minute|second)\b/ },
  {
    // Any DateTimeFormat can print a time from an options variable, so each use is listed.
    name: 'Intl.DateTimeFormat (use lib/dates.ts for a time)',
    pattern: /\bDateTimeFormat\b/,
    allow: {
      'lib/timezones.ts': 'zone names and offsets, no time of day',
      'lib/db/repos/households.ts': 'validates a timezone name',
      'lib/screensaver/clock.ts': 'the date line (weekday, month, day); the time goes through formatTime',
    },
  },
  {
    name: 'AM / PM / am / pm text',
    pattern: /\b(?:AM|PM|am|pm|a\.m\.|p\.m\.)(?![\w-])/,
    allow: {
      'lib/recipe-ideas/spoken.ts': 'the verb in "I am out of milk", read from speech; no time',
    },
  },
  { name: 'hand-made 12-hour conversion of getHours()', pattern: /getHours\(\)[^\n;]*(?:%\s*12|[<>]=?\s*12)/ },
  { name: 'hand-made 12-hour conversion (h % 12 / h > 12)', pattern: /\b(?:h|hour|hours)\s*(?:%\s*12\b|[<>]=?\s*12\b)/ },
  {
    name: 'hand-built 24-hour string (getHours/getMinutes with padding or a colon)',
    pattern:
      /get(?:UTC)?(?:Hours|Minutes)\(\)(?:\.toString\(\))?\s*\)?\s*\.(?:padStart|padEnd)|(?:padStart|padEnd)\([^\n]*get(?:UTC)?(?:Hours|Minutes)\(\)|get(?:UTC)?Hours\(\)[^\n;]*['"`]:['"`]|get(?:UTC)?Hours\(\)\s*\}\s*:\s*\$\{/,
  },
  {
    name: 'hour and minute held in variables, then padded (getHours + padStart in one file)',
    pattern: (code) => /get(?:UTC)?(?:Hours|Minutes)\(\)/.test(code) && /\.(?:padStart|padEnd)\(\s*2/.test(code),
    allow: {
      'components/calendar/ScheduleView.tsx': 'pads a YYYY-MM-DD date key, no time',
    },
  },
  {
    name: 'time cut out of an ISO string (toISOString().slice(11, ...) / split("T")[1])',
    pattern: /toISOString\(\)\s*\.\s*(?:slice|substring|substr)\(\s*11\b|split\(\s*['"`]T['"`]\s*\)\s*\[\s*1\s*\]/,
  },
]

/**
 * Source with comments blanked out and strings kept. A real scan of quotes, template
 * literals and regex literals, so a '//' inside a string (' // ') does not hide the code
 * after it, and a quote inside a regex does not open a string.
 */
export function stripComments(src: string): string {
  let out = ''
  let i = 0
  const n = src.length
  const templateDepth: number[] = [] // brace depth at which each open `${` resumes the template
  let braces = 0
  let lastSignificant = ''
  const regexAllowedAfter = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^'])
  const readTemplate = () => {
    // at a backtick or after a closing `}` of ${...}: copy template text until `${` or the closing backtick
    while (i < n) {
      const c = src[i]
      if (c === '\\') {
        out += c + (src[i + 1] ?? '')
        i += 2
      } else if (c === '`') {
        out += c
        i++
        return
      } else if (c === '$' && src[i + 1] === '{') {
        out += '${'
        i += 2
        templateDepth.push(braces)
        braces++
        return
      } else {
        out += c
        i++
      }
    }
  }
  while (i < n) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2)
      const stop = end === -1 ? n : end + 2
      out += src.slice(i, stop).replace(/[^\n]/g, ' ')
      i = stop
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
      out += src.slice(i, j + 1)
      i = j + 1
      lastSignificant = c
      continue
    }
    if (c === '`') {
      out += c
      i++
      readTemplate()
      lastSignificant = '`'
      continue
    }
    if (c === '/' && regexAllowedAfter.has(lastSignificant)) {
      let j = i + 1
      let inClass = false
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') j += 2
        else {
          if (src[j] === '[') inClass = true
          else if (src[j] === ']') inClass = false
          else if (src[j] === '/' && !inClass) break
          j++
        }
      }
      out += src.slice(i, j + 1)
      i = j + 1
      lastSignificant = '/'
      continue
    }
    if (c === '{') braces++
    if (c === '}') {
      braces--
      if (templateDepth.length > 0 && templateDepth[templateDepth.length - 1] === braces) {
        templateDepth.pop()
        out += c
        i++
        readTemplate()
        continue
      }
    }
    out += c
    i++
    if (!/\s/.test(c)) lastSignificant = c === ')' || c === ']' ? ')' : c
  }
  return out
}

/** Violations as "path: rule" lines. Pure: takes a map of relative path to source text. */
export function findHandMadeTimeFormatting(files: Files): string[] {
  const out: string[] = []
  for (const [path, text] of Object.entries(files)) {
    if (ALLOWED.has(path) || TEST_FILE.test(path)) continue
    const code = stripComments(text)
    for (const rule of RULES) {
      if (rule.allow && path in rule.allow) continue
      if (typeof rule.pattern === 'function' ? rule.pattern(code) : rule.pattern.test(code)) out.push(`${path}: ${rule.name}`)
    }
  }
  return out
}

function loadTree(): Files {
  const out: Files = {}
  for (const name of readdirSync(ROOT, { recursive: true })) {
    const rel = String(name).split('\\').join('/')
    if (rel.split('/').some((part) => SKIPPED_DIRS.has(part))) continue
    if (!SOURCE_FILE.test(rel)) continue
    const abs = join(ROOT, rel)
    if (!statSync(abs).isFile()) continue
    out[rel] = readFileSync(abs, 'utf8')
  }
  return out
}

describe('time formatting goes through lib/dates.ts', () => {
  it('no screen, component, hook or lib file formats a time by hand', () => {
    expect(findHandMadeTimeFormatting(loadTree())).toEqual([])
  })

  it('the scan covers the app folders', () => {
    const paths = Object.keys(loadTree())
    for (const p of ['app/event/[id].tsx', 'components/calendar/DayView.tsx', 'lib/dates.ts', 'hooks/useTimeFormat.ts']) {
      expect(paths).toContain(p)
    }
  })

  it('the screens that show times use the setting', () => {
    const tree = loadTree()
    const consumers = [
      'components/calendar/DayView.tsx',
      'components/calendar/WeekView.tsx',
      'components/calendar/ScheduleView.tsx',
      'app/event/[id].tsx',
      'app/task/[id].tsx',
      'components/events/EventForm.tsx',
      'components/ui/TimeSelect.tsx',
      'app/settings/appearance.tsx',
      'app/settings/notifications.tsx',
      'app/settings/screensaver.tsx',
      'components/display/ScreensaverProvider.tsx',
    ]
    for (const p of consumers) expect(tree[p], p).toMatch(/useTimeFormat/)
  })
})

describe('the scanner (mutation tests)', () => {
  const scan = (src: string, path = 'components/Foo.tsx') => findHandMadeTimeFormatting({ [path]: src })

  it('passes code that uses the helper', () => {
    expect(scan("const { formatTime } = useTimeFormat()\nconst t = formatTime(new Date())")).toEqual([])
    expect(scan('const t = n.toLocaleString("en-US")', 'lib/photo-albums.ts')).toEqual([]) // a listed number use
  })

  it.each([
    ["const o = { hour: 'numeric', minute: '2-digit' }", 'Intl hour field'],
    ["new Intl.DateTimeFormat(undefined, { hour: '2-digit' })", 'Intl hour field'],
    ['const o = { hour12: true }', 'hour12'],
    ["const o = { hourCycle: 'h23' }", 'hour12'],
    ["d.toLocaleTimeString([], { minute: '2-digit' })", 'toLocaleTimeString'],
    ['const s = d.toLocaleString()', 'toLocaleString'],
    ["const s = d.toLocaleString('en-US')", 'toLocaleString'],
    ["const s = d.toLocaleString(locale, opts)", 'toLocaleString'],
    ["const s = d.toLocaleDateString('en-US', { hour: 'numeric' })", 'toLocaleDateString'],
    ["fmt(d, 'h:mm a')", 'format string'],
    ["fmt(d, 'HH:mm')", 'format string'],
    ["const f = { format: 'hh:mm' }", 'format string'],
    ["const s = h < 12 ? 'AM' : 'PM'", 'AM / PM'],
    ['const s = `${h} PM`', 'AM / PM'],
    ["const s = h < 12 ? 'am' : 'pm'", 'AM / PM'],
    ["const s = `${h}:00 pm`", 'AM / PM'],
    ['const x = d.getHours() % 12', 'getHours()'],
    ['const x = d.getHours() > 12 ? 1 : 2', 'getHours()'],
    ['const x = h > 12 ? h - 12 : h', '12-hour conversion'],
    ["const o = { timeStyle: 'short' }", 'timeStyle'],
    // Hand-built 24-hour strings.
    ["const s = String(d.getHours()).padStart(2, '0') + ':00'", 'hand-built 24-hour'],
    ["const s = d.getMinutes().toString().padStart(2, '0')", 'hand-built 24-hour'],
    ["const s = `${d.getHours()}:${m}`", 'hand-built 24-hour'],
    ["const s = d.getHours() + ':' + m", 'hand-built 24-hour'],
    ["const h = d.getHours()\nconst m = d.getMinutes()\nconst s = `${pad(h)}:${String(m).padStart(2, '0')}`", 'held in variables'],
    // Other ways to get a time out of a Date.
    ['const s = d.toTimeString().slice(0, 5)', 'toTimeString'],
    ['const s = d.toISOString().slice(11, 16)', 'ISO string'],
    ['const s = d.toISOString().substring(11, 16)', 'ISO string'],
    ["const s = d.toISOString().split('T')[1]", 'ISO string'],
    // Intl through an options variable.
    ['const f = new Intl.DateTimeFormat(locale, opts)', 'Intl.DateTimeFormat'],
    ['const f = Intl.DateTimeFormat(undefined, OPTIONS).format(d)', 'Intl.DateTimeFormat'],
    // Code that follows a '//' inside a string on the same line is still scanned.
    ["const sep = ' // '; const t = d.toLocaleTimeString()", 'toLocaleTimeString'],
    ['const sep = " // "; const o = { hour: "numeric" }', 'Intl hour field'],
    ["const url = `http://x/${d.toTimeString()}`", 'toTimeString'],
    ["const re = /['\"]/; const t = d.toLocaleTimeString()", 'toLocaleTimeString'],
  ])('flags %s', (src, rule) => {
    const hits = scan(src)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.join('\n')).toContain(rule)
  })

  it('flags it in a brand-new folder too', () => {
    expect(scan("const o = { hour: 'numeric' }", 'features/new/Clock.tsx')).toHaveLength(1)
  })

  it('ignores listed exceptions only for their own rule', () => {
    expect(scan('const n = count.toLocaleString("en-US")', 'lib/photo-import.ts')).toEqual([])
    expect(scan('const t = d.toLocaleTimeString()', 'lib/photo-import.ts')).toHaveLength(1)
    expect(scan('const f = new Intl.DateTimeFormat(l, o)', 'lib/timezones.ts')).toEqual([])
    expect(scan("const o = { hour: 'numeric' }", 'lib/timezones.ts')).toHaveLength(1)
  })

  it('strips comments but not code after a string containing slashes', () => {
    expect(stripComments("const a = ' // '; const b = 1 // note")).toBe("const a = ' // '; const b = 1 ")
    expect(stripComments('const u = `http://x/${a}` // c')).toBe('const u = `http://x/${a}` ')
    expect(stripComments('/* x\ny */ const a = 1')).toBe('    \n     const a = 1')
  })

  it('ignores comments, tests and the allowed files', () => {
    expect(scan("// shows 3 PM, hour: 'numeric'\n/* h:mm a */ const a = 1")).toEqual([])
    expect(scan("const o = { hour: 'numeric' }", 'lib/Foo.test.ts')).toEqual([])
    expect(scan("const o = { hour: 'numeric' }", 'lib/dates.ts')).toEqual([])
    expect(scan("const o = { hour: 'numeric' }", 'lib/wallclock.ts')).toEqual([])
  })

  it("allows 'HH:mm' in messages and stored-value descriptions (not a format call)", () => {
    expect(scan("throw new Error(`must be 'HH:mm'; got ${v}`)")).toEqual([])
  })
})
