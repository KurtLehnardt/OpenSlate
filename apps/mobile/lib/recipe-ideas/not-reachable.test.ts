/**
 * Nothing in the app can write a recipe with AI yet (docs/specs/recipe-ideas.md, row 10 of section 14). The
 * settings (row 13) reach lib/ai: they set up the key and ask for the list of models. Plan my week (row 14) asks a
 * model to choose among the family's own recipes, and that is all.
 * This follows every import from the app's entry and all its routes. The PR that adds the screen "New recipe"
 * changes the first test on purpose; the other ones stay.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SKIPPED = new Set(['node_modules', 'ios', 'android', 'dist', '.expo', 'integration'])
const isTest = (file: string) => /\.test\.tsx?$/.test(file) || /(^|\/)testing\//.test(file)

const sources = (): string[] =>
  readdirSync(ROOT, { recursive: true })
    .map((n) => String(n).replace(/\\/g, '/'))
    .filter((n) => /\.tsx?$/.test(n) && !n.endsWith('.d.ts') && !n.split('/').some((part) => SKIPPED.has(part) || part.startsWith('.')))
    .map((n) => join(ROOT, n))

/** The files a source names in an import, an export, a require or a dynamic import. Types count too: that is stricter. */
function importsOf(file: string, read: (f: string) => string = (f) => readFileSync(f, 'utf8')): string[] {
  const out: string[] = []
  for (const m of read(file).matchAll(/(?:from|import|require)\s*\(?\s*(['"`])(\.{1,2}\/[^'"`]*|\.{1,2})\1/g)) {
    const base = resolve(dirname(file), m[2])
    const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}.ios.ts`, `${base}.ios.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((f) => /\.tsx?$/.test(f) && existsSync(f))
    if (hit) out.push(hit)
  }
  return out
}

function reachable(from: readonly string[], read?: (f: string) => string): Set<string> {
  const seen = new Set(from)
  const todo = [...from]
  while (todo.length > 0) {
    for (const next of importsOf(todo.pop()!, read)) {
      if (seen.has(next)) continue
      seen.add(next)
      todo.push(next)
    }
  }
  return seen
}

const all = sources()
const name = (file: string) => relative(ROOT, file)
const routes = all.filter((f) => name(f).startsWith('app/') || /^(index|App)\.tsx?$/.test(name(f)))
const using = (pattern: RegExp) => all.filter((f) => !isTest(name(f)) && pattern.test(readFileSync(f, 'utf8'))).map(name).sort()

describe('AI recipes in a release', () => {
  it('no route reaches the code that asks a model for a recipe', () => {
    const files = [...reachable(routes)].map(name)
    expect(files.filter((f) => /^lib\/recipe-ideas\/(new-recipe|testing\/.*)\.ts$/.test(f) || f.startsWith('lib/ai/testing/'))).toEqual([])
    // The guard gives a writer to whoever asks for one. Only the plan does, and it has no other task.
    expect(using(/\.writer\s*(?:\?\.)?\(|\bwriteNewRecipe\b/)).toEqual(['hooks/useAiPlan.ts', 'lib/recipe-ideas/new-recipe.ts'])
    expect(using(/generateJson\(\s*['"`]recipe/)).toEqual(['lib/recipe-ideas/new-recipe.ts'])
    expect(using(/\.readPhoto\s*(?:\?\.)?\(/)).toEqual([])
    // The walk works: it finds the form, what the form imports, and most of the app.
    expect(files).toEqual(expect.arrayContaining(['app/recipe/new.tsx', 'lib/recipe-ideas/form-check.ts', 'components/recipe-ideas/AiMark.tsx', 'lib/db/client.ts']))
    expect(files.length).toBeGreaterThan(300)
  })

  it('and the walk would find a route that did', () => {
    const screen = join(ROOT, 'app/recipe/index.tsx')
    const read = (f: string) => readFileSync(f, 'utf8') + (f === screen ? "\nvoid import('../../lib/recipe-ideas/new-recipe')\n" : '')
    expect([...reachable(routes, read)].map(name)).toContain('lib/recipe-ideas/new-recipe.ts')
  })

  it('only the checked answer of a request becomes a generated draft', () => {
    expect(using(/\bdraftFromGenerated\b/)).toEqual(['lib/recipe-ideas/new-recipe.ts', 'lib/recipe-import/review.ts'])
    expect(using(/\bgenerated:/)).toEqual(['lib/recipe-import/review.ts'])
    expect(using(/\bwriteNewRecipe\b/)).toEqual(['lib/recipe-ideas/new-recipe.ts'])
  })

  it('only the form writes the mark', () => {
    expect(using(/['"`]ai_generated['"`]/)).toEqual(['app/recipe/new.tsx', 'components/recipe-ideas/AiMark.tsx', 'lib/db/migrations.ts', 'lib/recipe-import/review.ts'])
  })
})
