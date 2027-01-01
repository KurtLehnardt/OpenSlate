/**
 * One path in the app leads to a model that writes a recipe: "New recipe from these", for Apple's model on this
 * device or the provider with the family's own key (docs/specs/recipe-ideas.md, rows 11 and 15 of section 14). The settings (row 13) reach lib/ai too: they set up the
 * key and ask for the list of models. Plan my week (row 14) asks a model to choose among the family's own recipes,
 * and that is all. A photo goes to the provider in one place, after a parent saw it (part B of row 15). This follows every import from the app's entry and all its routes. A PR that adds another way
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
/** The files that import `file`, tests aside. */
const importers = (file: string) => all.filter((f) => !isTest(name(f)) && importsOf(f).includes(join(ROOT, file))).map(name).sort()

describe('AI recipes in a release', () => {
  it('one path leads to the code that asks a model: the panel on "What can I make?"', () => {
    const files = [...reachable(routes)].map(name)
    expect(files.filter((f) => f.startsWith('lib/recipe-ideas/testing/') || f.startsWith('lib/ai/testing/'))).toEqual([])
    // Who imports whom, from the request to the screen. A second name in one of these lists is a second way in.
    expect(importers('lib/recipe-ideas/new-recipe.ts')).toEqual(['hooks/useNewRecipe.ts'])
    expect(importers('lib/ai/apple.ts')).toEqual(['hooks/useNewRecipe.ts', 'lib/ai/measure-apple.ts'])
    expect(importers('hooks/useNewRecipe.ts')).toEqual(['components/recipe-ideas/NewRecipe.tsx'])
    expect(importers('components/recipe-ideas/NewRecipe.tsx')).toEqual(['components/recipe-ideas/sources.ts'])
    expect(using(/\bLATER_SOURCES\b/)).toEqual(['app/recipe/ideas.tsx', 'components/recipe-ideas/sources.ts'])
    // The guard gives a writer for a provider to whoever asks for one: the plan, the new recipe, the text of a document (#183) and the photos.
    expect(using(/\.writer\s*(?:\?\.)?\(/)).toEqual(['hooks/useAiPlan.ts', 'hooks/useNewRecipe.ts', 'hooks/useSendDocument.ts', 'hooks/useSendPhotos.ts'])
    expect(using(/generateJson\(\s*['"`]document/)).toEqual(['hooks/useSendDocument.ts'])
    expect(using(/generateJson\(\s*['"`]plan/)).toEqual(['lib/ai/meal-plan-ai.ts'])
    expect(using(/generateJson\(\s*['"`]recipe/)).toEqual(['lib/ai/measure-apple.ts', 'lib/recipe-ideas/new-recipe.ts'])
    expect(using(/\.\s*read(?:Photo|Recipe|Document)\s*!?\s*(?:\?\.)?\(/)).toEqual(['hooks/useSendPhotos.ts'])
    expect(using(/\bcreateAppleWriter\b/)).toEqual(['hooks/useNewRecipe.ts', 'lib/ai/apple.ts', 'lib/ai/measure-apple.ts'])
    // The walk works: it finds the form, what the form imports, and most of the app.
    expect(files).toEqual(expect.arrayContaining(['app/recipe/new.tsx', 'lib/recipe-ideas/form-check.ts', 'components/recipe-ideas/AiMark.tsx', 'lib/db/client.ts', 'lib/recipe-ideas/new-recipe.ts']))
    expect(files.length).toBeGreaterThan(300)
  })

  it('and that path asks for the switch and for a parent first, and is shown only where the model is', () => {
    const hook = readFileSync(join(ROOT, 'hooks/useNewRecipe.ts'), 'utf8').replace(/\s+/g, ' ')
    // The choice in the settings first, then the parent, right before the writer gets the request.
    expect(hook).toContain('if (!(await isChosenWriter(by)) || ')
    expect(hook).toContain("access: async () => ((await parent.request(REQUEST_PIN_TITLE)) ? allowed() : 'denied')")
    expect(hook).toContain("if (!(await parent.request(REQUEST_PIN_TITLE, { consents: !given })) || signal.aborted) return 'denied'")
    expect(hook.match(/\ballowed\(\)/g)).toHaveLength(2)
    expect(hook).toContain('writeNewRecipe({ ...to, missing, rules: storedRules, signal })')
    expect(using(/\bNewRecipe\s+chosen=/)).toEqual(['app/recipe/ideas.tsx'])
    expect(readFileSync(join(ROOT, 'app/recipe/ideas.tsx'), 'utf8').match(/.*<NewRecipe\b.*/g)).toEqual([expect.stringContaining("{can.newRecipe === 'show' && NewRecipe && ")])
  })

  it('a photo is sent in one place, once, after a parent saw it, agreed and entered the PIN', () => {
    // A photo counts as approved only in this function, and only the hook calls it.
    expect(using(/\bapproved:\s*true\b/)).toEqual(['components/ai/preparePhoto.ts'])
    expect(using(/\bapprovedPhoto\b/)).toEqual(['components/ai/preparePhoto.ts', 'hooks/useSendPhotos.ts'])
    expect(importers('hooks/useSendPhotos.ts')).toEqual(['app/event/import.tsx', 'app/recipe/import-photo.tsx', 'components/recipe-ideas/PhotoSource.tsx', 'hooks/useSendDocument.ts'])
    const hook = readFileSync(join(ROOT, 'hooks/useSendPhotos.ts'), 'utf8').replace(/\s+/g, ' ')
    const steps = [
      "if (!given && !(await ask({ ask: 'consent', to, kind }, signal))) return STOPPED",
      "if (!(await ask({ ask: 'photos', to, task, photos: files }, signal))) return STOPPED",
      'if (!(await parent.request(pinTitle(files.length, !given), { consents: !given })) || signal.aborted) return STOPPED',
      'await approvedPhoto(file)',
      "task === 'recipe_photo' ? await writer.readRecipe!(photos, signal) : task === 'photo' ? await writer.readPhoto!(photos[0], signal) : await writer.readDocument!(photos[0], signal)",
    ]
    const places = steps.map((step) => hook.indexOf(step))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    // One request, and no loop around it.
    expect(hook.match(/writer\.read/g)).toHaveLength(3)
    expect(hook.match(/\baiGuard\.writer\(/g)).toHaveLength(1)
  })

  it('the text of a document is sent in one place, once, after a parent saw it, agreed and entered the PIN', () => {
    expect(importers('hooks/useSendDocument.ts')).toEqual(['app/event/import.tsx'])
    const hook = readFileSync(join(ROOT, 'hooks/useSendDocument.ts'), 'utf8').replace(/\s+/g, ' ')
    const steps = [
      "if (!given && !(await ask({ ask: 'consent', to, kind: 'documents' }, signal))) return STOPPED",
      "if (!(await ask({ ask: 'text', to, payload, cut }, signal))) return STOPPED",
      "if (!(await parent.request(`PIN to ${given ? '' : 'agree and '}send this text`, { consents: !given })) || signal.aborted) return STOPPED",
      "if (!given) await giveAiConsent(d, to, new Date(), 'documents')",
      "await aiGuard.writer(to, model.id).generateJson('document', payload, signal)",
    ]
    const places = steps.map((step) => hook.indexOf(step))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(hook.match(/generateJson/g)).toHaveLength(1)
  })

  it('the names of the food rules for a provider come from one place, which leaves out the tags to skip', () => {
    // A new file here can hand a tag, and with it a name, to a provider. Use recipeRequest and rulesForProvider instead.
    expect(using(/\bbuildRecipePayload\b/)).toEqual(['lib/ai/apple.ts', 'lib/ai/payload.ts', 'lib/ai/recipe-ai.ts', 'lib/ai/types.ts'])
    expect(using(/\bnamedRules\b/)).toEqual(['components/recipe-ideas/NewRecipe.tsx', 'hooks/useNewRecipe.ts', 'lib/ai/recipe-ai.ts'])
    const read = (f: string) => readFileSync(join(ROOT, f), 'utf8').replace(/\s+/g, ' ')
    expect(read('hooks/useNewRecipe.ts').match(/\bnamedRules\(/g)).toHaveLength(1)
    expect(read('hooks/useNewRecipe.ts')).toContain('payload: { ...namedRules(rules), use, wish }, access: async () => ((await parent.request(REQUEST_PIN_TITLE)) ? ')
    expect(read('hooks/useNewRecipe.ts')).toContain('const payload = recipeRequest({ chosen, missing, rules, wish })')
    expect(read('components/recipe-ideas/NewRecipe.tsx')).toContain("by === 'apple' ? namedRules(rules) : rulesForProvider(rules)")
  })

  it('the measurement is for development builds, has families of its own, and opens nothing', () => {
    expect(importers('lib/ai/measure-apple.ts')).toEqual(['components/recipe-ideas/MeasureRecipes.tsx'])
    expect(importers('components/recipe-ideas/MeasureRecipes.tsx')).toEqual(['app/settings/recipe-ideas.tsx'])
    const page = readFileSync(join(ROOT, 'app/settings/recipe-ideas.tsx'), 'utf8')
    expect(page).toContain("const isDevBuild = typeof __DEV__ !== 'undefined' && __DEV__ === true\n")
    expect(page.match(/.*<MeasureRecipes\b.*/g)).toEqual(["      {isDevBuild && writers.includes('apple') ? <MeasureRecipes /> : null}"])
    const both = ['lib/ai/measure-apple.ts', 'components/recipe-ideas/MeasureRecipes.tsx'].map((f) => readFileSync(join(ROOT, f), 'utf8')).join('')
    expect(both).not.toMatch(/setPendingDraft|useRouter|getRepos|getDb|useHousehold|logError\([^)]*(?:results|text)/)
  })

  it('and the walk would find a route that did', () => {
    const screen = join(ROOT, 'app/recipe/index.tsx')
    const read = (f: string) => readFileSync(f, 'utf8') + (f === screen ? "\nvoid import('../../lib/recipe-ideas/testing/fake-writer')\n" : '')
    expect([...reachable(routes, read)].map(name)).toContain('lib/recipe-ideas/testing/fake-writer.ts')
  })

  it('only the checked answer of a request becomes a generated draft', () => {
    expect(using(/\bdraftFromGenerated\b/)).toEqual(['lib/recipe-ideas/new-recipe.ts', 'lib/recipe-import/review.ts'])
    expect(using(/\bgenerated:/)).toEqual(['lib/recipe-import/review.ts'])
    expect(using(/\bwriteNewRecipe\b/)).toEqual(['hooks/useNewRecipe.ts', 'lib/recipe-ideas/new-recipe.ts'])
  })

  it('only the form writes the mark', () => {
    expect(using(/['"`]ai_generated['"`]/)).toEqual(['app/recipe/new.tsx', 'components/recipe-ideas/AiMark.tsx', 'lib/db/migrations.ts', 'lib/recipe-import/review.ts'])
  })
})
