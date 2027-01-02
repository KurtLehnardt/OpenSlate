/**
 * Runs one of the app's pure TypeScript modules in plain Node: `node run-ts.cjs ./script.ts`.
 *
 * For tests that must be able to stop the code they try: a loop that never ends blocks a vitest worker for good, but a
 * child process can be killed. Only for modules that do not load React Native.
 */
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const ts = require('typescript')

require.extensions['.ts'] = (module, file) => {
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions }).outputText, file)
}
require(resolve(process.argv[2]))
