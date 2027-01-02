/**
 * Runs one of the app's pure TypeScript modules in plain Node: `node run-ts.cjs ./script.ts`.
 *
 * For tests with a hard time limit: a child process can be stopped from outside, a vitest worker cannot. Only for modules
 * that do not load React Native.
 */
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const ts = require('typescript')

require.extensions['.ts'] = (module, file) => {
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions }).outputText, file)
}
require(resolve(process.argv[2]))
