/**
 * The command layer runs without a screen, before React is there (docs/specs/smart-home.md 4.3, 5). So nothing that it
 * loads, however far away, may be React, a hook, a component, a context or a screen. It also has no SQL of its own, does
 * not open the database by itself, and logs only through ./run.ts, which leaves out what was said.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const FOLDER = 'lib/commands'
const SOURCES = readdirSync(join(ROOT, FOLDER), { recursive: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => `${FOLDER}/${f}`)

/** React, anything made for it, and React Native. The polyfill for random values is a plain module. */
const VIEW_PACKAGE = /^(?:react|react-dom|react-native(?!-get-random-values$)(?:-.*)?|expo-router|@react-native.*|@react-navigation|@tanstack)(?:\/|$)/
const VIEW_FOLDER = /^(?:app|components|contexts|hooks|store|theme)\//
/** What a file of this folder may not load directly: it is given the database (CommandDeps). */
const CLIENT = 'lib/db/client.ts'

/** The one exception: the first question about the time zone starts a watch with AppState, which needs no view. */
const ALLOWED = new Set(['lib/wallclock.ts loads react-native'])

type Files = (path: string) => string | null
const onDisk: Files = (path) => {
  try {
    return readFileSync(join(ROOT, path), 'utf8')
  } catch {
    // No such file, or a folder.
    return null
  }
}

/** What a file loads when it runs: types are gone by then. */
function loads(path: string, text: string): string[] {
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const named = node.importClause?.namedBindings
      const onlyTypes = node.importClause?.isTypeOnly
        || (!!named && ts.isNamedImports(named) && !node.importClause?.name && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly))
      if (!onlyTypes) out.push(node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push(node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
      const called = node.expression
      if (called.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(called) && called.text === 'require')) out.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS))
  return out
}

/** Every way from the folder to something with a view, and every file on the way that was read. */
function check(entries: readonly string[], files: Files): { problems: string[]; seen: Set<string> } {
  const problems: string[] = []
  const seen = new Set<string>(entries)
  const queue = [...entries]
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    for (const spec of loads(path, files(path) ?? '')) {
      if (!spec.startsWith('.')) {
        if (VIEW_PACKAGE.test(spec)) problems.push(`${path} loads ${spec}`)
        continue
      }
      const base = relative(ROOT, resolve(ROOT, dirname(path), spec))
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((p) => files(p) !== null)
      if (!target) problems.push(`${path} loads ${spec}, which was not found`)
      else if (VIEW_FOLDER.test(target) || (target === CLIENT && path.startsWith(FOLDER))) problems.push(`${path} loads ${target}`)
      else if (!seen.has(target)) {
        seen.add(target)
        if (/\.tsx?$/.test(target)) queue.push(target)
      }
    }
  }
  return { problems: problems.filter((p) => !ALLOWED.has(p)), seen }
}

describe('what the command layer loads', () => {
  it('has no React, no hook, no component and no screen in it', () => {
    const { problems, seen } = check(SOURCES, onDisk)
    expect(problems).toEqual([])
    // It really followed the imports to the repositories.
    expect([...seen]).toEqual(expect.arrayContaining(['lib/commands/run.ts', 'lib/db/repos/list-items.ts', 'lib/meal-plan/settings.ts']))
  })

  it.each([
    ["import React from 'react'", 'react'],
    ["import { useMemo } from 'react'", 'react'],
    ["import { Platform } from 'react-native'", 'react-native'],
    ["import { useQuery } from '@tanstack/react-query'", '@tanstack/react-query'],
    ["import { router } from 'expo-router'", 'expo-router'],
    ["const r = require('react')", 'react'],
    ["const r = await import('react-native')", 'react-native'],
    ["export { useAddItem } from '../../hooks/mutations/useListMutations'", 'hooks/mutations/useListMutations.ts'],
    ["import { listChanges } from '../../hooks/mutations/listInput'", 'hooks/mutations/listInput.ts'],
    ["import { ListCard } from '../../components/lists/ListCard'", 'components/lists/ListCard.tsx'],
    ["import { getDb } from '../db/client'", 'lib/db/client.ts'],
  ])('finds %s', (line, found) => {
    const file = `${FOLDER}/new.ts`
    expect(check([file], (path) => (path === file ? line : onDisk(path))).problems).toContain(`${file} loads ${found}`)
  })

  it('finds React behind another file', () => {
    const extra: Record<string, string> = { [`${FOLDER}/new.ts`]: "import { x } from '../far'", 'lib/far.ts': "import { useState } from 'react'\nexport const x = useState" }
    expect(check([`${FOLDER}/new.ts`], (path) => extra[path] ?? onDisk(path)).problems).toEqual(['lib/far.ts loads react'])
  })

  it('the exception is still needed, and it is only for AppState', () => {
    const text = onDisk('lib/wallclock.ts')!
    expect(loads('lib/wallclock.ts', text)).toContain('react-native')
    expect(text).toContain("const { AppState } = require('react-native')")
  })

  it('lets a type through', () => {
    const file = `${FOLDER}/new.ts`
    const text = "import type { ReactNode } from 'react'\nimport { type FC } from 'react'"
    expect(check([file], (path) => (path === file ? text : onDisk(path))).problems).toEqual([])
  })
})

describe('what the command layer does not do itself', () => {
  const code = (path: string) => (onDisk(path) ?? '').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')

  it.each(SOURCES)('%s has no SQL and calls no driver but for its transaction', (path) => {
    expect(code(path)).not.toMatch(/\b(?:SELECT|INSERT INTO|UPDATE \w+ SET|DELETE FROM)\b/)
    expect(code(path)).not.toMatch(/\.(?:run|all|get|exec|batch)\s*(?:<[^>]*>)?\(\s*['"`]/)
  })

  it('only run.ts logs, and nothing writes to the console', () => {
    expect(SOURCES.filter((path) => /logger|\blog(?:Info|Warn|Error)\b/.test(code(path)))).toEqual([`${FOLDER}/run.ts`])
    expect(SOURCES.filter((path) => /\bconsole\b/.test(code(path)))).toEqual([])
  })
})
