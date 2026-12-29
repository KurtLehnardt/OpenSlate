import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The model runs on the device, and nobody keeps or logs what is asked (docs/specs/recipe-ideas.md, sections 8 and 9.2).
 * The same Apple framework also has a model on a server, and nothing at run time would show which one was
 * used. So this reads the source of every native file of the app.
 */
const MODULES = join(import.meta.dirname, '..')
const HERE = 'openslate-foundation-models/ios/'

/** Without comments, so that a sentence about a call is not one. */
const codeOf = (path: string): string => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
const flat = (code: string): string => code.replace(/\s+/g, ' ').trim()
const count = (code: string, wanted: RegExp): number => [...code.matchAll(wanted)].length

/** The body of the function whose declaration contains `start`, by its braces. */
function bodyOf(code: string, start: string): string {
  const from = code.indexOf(start)
  expect(from, start).toBeGreaterThan(-1)
  let depth = 0
  for (let i = code.indexOf('{', from); i < code.length; i++) {
    if (code[i] === '{') depth++
    if (code[i] === '}' && --depth === 0) return flat(code.slice(from, i + 1))
  }
  throw new Error(`${start} has no end`)
}

const swift = (readdirSync(MODULES, { recursive: true }) as string[])
  .filter((name) => /\.(swift|m|mm|h)$/.test(name) && !/(^|\/)(node_modules|Pods|build)\//.test(name))
  .map((file) => ({ file, code: codeOf(join(MODULES, file)) }))
const own = swift.filter((s) => s.file.startsWith(HERE))
const code = (name: string) => own.find((s) => s.file === `${HERE}${name}`)!.code
const model = code('OnDeviceModel.swift')
const recipe = code('OnDeviceRecipe.swift')
const door = code('OpenSlateFoundationModelsModule.swift')

describe("Apple's model stays on the device", () => {
  it('only two native files use the framework', () => {
    const using = swift.filter((s) => /\bimport FoundationModels\b|LanguageModel/.test(s.code)).map((s) => s.file)
    expect(using.sort()).toEqual([`${HERE}OnDeviceModel.swift`, `${HERE}OnDeviceRecipe.swift`])
  })

  it('every session gets the model of the device, and the model on a server is never named', () => {
    expect(count(recipe, /LanguageModelSession\s*\(/g)).toBe(1)
    expect(recipe).toContain('LanguageModelSession(model: model, instructions: instructions)')
    expect([model, recipe].flatMap((c) => c.match(/\b(?:let|var) model\b.*/g) ?? []).map((l) => l.trim())).toEqual([
      'let model = SystemLanguageModel.default',
      'let model = SystemLanguageModel.default',
    ])
    for (const s of swift) expect(s.code, s.file).not.toMatch(/PrivateCloudCompute|CloudCompute/i)
  })

  it('nothing is sent, stored or logged', () => {
    expect(own).toHaveLength(3)
    for (const { file, code: text } of own) {
      expect(text, file).not.toMatch(/FileManager|FileHandle|\.write\(|URLSession|URLRequest|\bNW[A-Z]|UserDefaults|\b(?:debugP|p)rint\(|\bdump\(|NSLog|os_log|Logger|logFeedback|CryptoKit/)
    }
  })

  it('an error leaves as a code, never with its text', () => {
    for (const { file, code: text } of own) {
      expect(text, file).not.toMatch(/localizedDescription|errorDescription|failureReason|String\((?:describing|reflecting)|\\\(error|promise\.reject/)
    }
    expect(bodyOf(recipe, 'static func recipe(')).toMatch(/\} catch \{ return \.failure\(failure\(for: error\)\) \} \}$/)
  })

  it("Apple's guardrails stay as they are", () => {
    expect(recipe + model).not.toMatch(/guardrails|permissive/i)
  })
})

describe('the app starts without the framework', () => {
  it('it is linked weakly, for every system the app supports', () => {
    const podspec = readFileSync(join(MODULES, HERE, 'OpenSlateFoundationModels.podspec'), 'utf8')
    expect(podspec).toContain("s.weak_frameworks = 'FoundationModels'")
    expect(podspec).toContain("s.platforms      = { :ios => '15.1' }")
    expect(podspec).not.toMatch(/s\.frameworks?\b/)
  })

  it('and every use is behind a check of the system version', () => {
    expect(recipe).toMatch(/@available\(iOS 26\.0, macOS 26\.0, \*\)\s*extension OnDeviceModel \{/)
    expect(bodyOf(model, 'func status(')).toMatch(/if #available\(iOS 26\.0, macOS 26\.0, \*\) \{ let model = SystemLanguageModel\.default .*#endif return Status\(state: \.unsupported\) \}$/)
    expect(bodyOf(model, 'func writeRecipe(')).toMatch(/if #available\(iOS 26\.0, macOS 26\.0, \*\) \{ let request = .*#endif done\(\.failure\(\.notAvailable\)\) \}$/)
  })
})

describe('a request', () => {
  it('is alone', () => {
    expect(bodyOf(model, 'func writeRecipe(')).toContain('guard current == nil else { return done(.failure(.busy)) }')
    // After a cancel the next one waits until the model has really stopped.
    expect(count(model, /current = nil/g)).toBe(1)
    expect(bodyOf(model, 'request.task = Task')).toContain('if self?.current === request { self?.current = nil }')
  })

  it('stops at the time limit, on cancel and when the module goes', () => {
    expect(bodyOf(model, 'func writeRecipe(')).toContain('queue.asyncAfter(deadline: .now() + limit) { [weak self] in self?.stop(request, .timeout) }')
    expect(bodyOf(model, 'func stop(')).toContain('request.task?.cancel() settle(request, .failure(failure))')
    expect(bodyOf(model, 'func cancel(')).toContain('request.id == id { stop(request, .cancelled) }')
    expect(bodyOf(door, 'OnDestroy')).toContain('model.cancelAll()')
  })

  it('is answered once', () => {
    expect(bodyOf(model, 'func settle(')).toContain('let done = request.done request.done = nil done?(outcome)')
  })

  it('ends with a mark, because the framework calls a recipe complete that was cut at the limit', () => {
    const schema = bodyOf(recipe, 'func recipeSchema(')
    const names = [...schema.slice(schema.indexOf('name: "Recipe"')).matchAll(/\.init\(name: "(\w+)"/g)].map((m) => m[1])
    expect(names).toEqual(['title', 'description', 'servings', 'ingredients', 'steps', 'end'])
    expect(schema).toContain('.init(name: "end", schema: DynamicGenerationSchema(name: "End", anyOf: ["end"]))')
    // lib/ai/apple.ts asks for the mark and for as many steps as the schema.
    expect(schema).toContain('arrayOf: text, minimumElements: 4,')
  })

  it('gives no answer that the framework itself calls incomplete', () => {
    expect(bodyOf(recipe, 'static func recipe(')).toContain('return answer.isComplete ? .answer(answer.jsonString) : .failure(.invalid)')
    expect(count(recipe, /\.answer\(/g)).toBe(1)
  })
})
