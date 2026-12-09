import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/**
 * Runs the planner in the real Hermes VM that ships with React Native (the
 * `hermes` CLI), so determinism and timing are checked on the engine the
 * Expo app uses, not only on Node. Skipped when no CLI is installed.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** Path of the Hermes CLI from the installed react-native, or null. */
export function findHermes(): string | null {
  try {
    const req = createRequire(join(SRC, '../../../apps/mobile/package.json'))
    const rn = dirname(req.resolve('react-native/package.json'))
    const dir = process.platform === 'darwin' ? 'osx-bin' : process.platform === 'linux' ? 'linux64-bin' : 'win64-bin'
    const bin = join(rn, 'sdks', 'hermesc', dir, process.platform === 'win32' ? 'hermes.exe' : 'hermes')
    return existsSync(bin) ? bin : null
  } catch {
    return null
  }
}

/** Transpile the planner and the ingredient module it uses to one CommonJS script (ES2019, no bundler). */
export function bundle(entry: string): string {
  const modules: Record<string, { code: string; deps: Record<string, string> }> = {}
  const resolveSpec = (from: string, spec: string): string => {
    const base = resolve(dirname(from), spec)
    for (const c of [`${base}.ts`, join(base, 'index.ts')]) if (existsSync(c)) return c
    throw new Error(`Cannot resolve ${spec} from ${from}`)
  }
  const visit = (file: string) => {
    if (modules[file]) return
    const source = readFileSync(file, 'utf8')
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, esModuleInterop: false },
    }).outputText
    const deps: Record<string, string> = {}
    modules[file] = { code, deps }
    for (const m of code.matchAll(/require\("(\.[^"]*)"\)/g)) {
      deps[m[1]] = resolveSpec(file, m[1])
      visit(deps[m[1]])
    }
  }
  visit(entry)
  const defs = Object.entries(modules)
    .map(([k, v]) => `${JSON.stringify(k)}: { deps: ${JSON.stringify(v.deps)}, fn: function (module, exports, require) {\n${v.code}\n} }`)
    .join(',\n')
  return `var __defs = {\n${defs}\n};
var __cache = {};
function __load(key) {
  if (__cache[key]) return __cache[key].exports;
  var def = __defs[key];
  var module = { exports: {} };
  __cache[key] = module;
  def.fn(module, module.exports, function (spec) { return __load(def.deps[spec]); });
  return module.exports;
}
var __entry = __load(${JSON.stringify(entry)});
`
}

export interface HermesRun {
  /** JSON of the plan from the first run. */
  planJson: string
  /** Milliseconds of each timed run (`planMeals` with a fresh parse cache for the first, a shared one after). */
  coldMs: number
  warmMs: number
}

/**
 * Plan once and time it: `runs` plans, each with the same input and a fresh
 * recipe copy, then `runs` plans that share a parse cache. Returns the first
 * plan as JSON and the best time of each kind.
 */
export function runInHermes(hermes: string, input: unknown, runs = 3): HermesRun {
  const dir = mkdtempSync(join(tmpdir(), 'hermes-planner-'))
  try {
    const script = `${bundle(join(SRC, 'meal-planner/index.ts'))}
var __input = ${JSON.stringify(input)};
var __first = null;
var __cold = Infinity;
for (var i = 0; i < ${runs}; i++) {
  var copy = JSON.parse(JSON.stringify(__input));
  var t = Date.now();
  var plan = __entry.planMeals(copy);
  __cold = Math.min(__cold, Date.now() - t);
  if (__first === null) __first = JSON.stringify(plan);
}
var __cache2 = __entry.createParseCache();
var __warm = Infinity;
__entry.planMeals(Object.assign({}, __input, { options: { parseCache: __cache2 } }));
for (var j = 0; j < ${runs}; j++) {
  var t2 = Date.now();
  __entry.planMeals(Object.assign({}, __input, { seed: 'r' + j, options: { parseCache: __cache2 } }));
  __warm = Math.min(__warm, Date.now() - t2);
}
print(JSON.stringify({ plan: __first, cold: __cold, warm: __warm }));
`
    const file = join(dir, 'planner.js')
    writeFileSync(file, script)
    const out = execFileSync(hermes, [file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120_000 })
    const parsed = JSON.parse(out.trim().split('\n').pop()!) as { plan: string; cold: number; warm: number }
    return { planJson: parsed.plan, coldMs: parsed.cold, warmMs: parsed.warm }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Run `body` in Hermes after the module at `entry` (an absolute path under src/) is
 * loaded as `__entry`. `body` talks back with `print`. Returns the printed lines.
 */
export function runBodyInHermes(hermes: string, entry: string, body: string, timeoutMs = 300_000): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'hermes-body-'))
  try {
    const file = join(dir, 'script.js')
    writeFileSync(file, `${bundle(entry)}\n${body}\n`)
    const out = execFileSync(hermes, [file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs })
    return out.split('\n').filter(Boolean)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Absolute path of a file under packages/shared/src. */
export function srcPath(rel: string): string {
  return join(SRC, rel)
}
