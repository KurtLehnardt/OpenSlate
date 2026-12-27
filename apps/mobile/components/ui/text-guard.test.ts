/**
 * Every Text and TextInput is the app's own (components/ui/Text), so the text
 * size setting (#255) reaches it. A new screen that imports react-native's
 * would stay small beside the rest.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const mobile = resolve(import.meta.dirname, '../..')

/** Every source file under `dir`, but not tests and the test mocks. */
function sources(dir: string): string[] {
  return readdirSync(join(mobile, dir), { recursive: true })
    .map((name) => `${dir}/${name}`)
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.startsWith('components/testing/'))
}

/** The packages with a Text or TextInput of their own. */
const FROM = `['"](?:react-native|react-native-gesture-handler)['"]`

/** What a file takes from those packages that would draw unscaled text. */
function unscaled(source: string): string[] {
  const found: string[] = []
  const names = (list: string) => {
    for (const entry of list.split(',')) {
      const name = entry.trim().split(/\s+as\s+|\s*:\s*/)[0]
      if (name === 'Text' || name === 'TextInput') found.push(name)
    }
  }
  const imports = source.matchAll(new RegExp(`^import\\s+([^'";]*?)\\s+from\\s+${FROM}`, 'gm'))
  const exports = source.matchAll(new RegExp(`^export\\s+((?:type\\s+)?(?:\\*(?:\\s+as\\s+\\w+)?|\\{[^}]*\\}))\\s*from\\s+${FROM}`, 'gm'))
  for (const [, clause] of [...imports, ...exports]) {
    // `import type` draws nothing.
    if (clause.startsWith('type ')) continue
    // A default import, `* as` and `export *` all hand on RN.Text.
    if (!clause.startsWith('{')) found.push('the whole module')
    names(clause.match(/\{([^}]*)\}/)?.[1] ?? '')
  }
  // require(): some files take AppState this way, so only what reaches Text counts.
  for (const [, list, binding] of source.matchAll(new RegExp(`(?:\\{([^}]*)\\}|\\b(\\w+))\\s*=\\s*require\\(\\s*${FROM}\\s*\\)`, 'g'))) {
    if (list) names(list)
    else if (new RegExp(`\\b${binding}\\.(Text|TextInput)\\b`).test(source)) found.push('the whole module')
  }
  for (const [, name] of source.matchAll(new RegExp(`require\\(\\s*${FROM}\\s*\\)\\)?\\.(Text|TextInput)\\b`, 'g'))) found.push(name)
  if (/\bAnimated\.Text\b/.test(source)) found.push('Animated.Text')
  return found
}

describe('unscaled text', () => {
  it('the check sees the ways in', () => {
    expect(unscaled(`import { View, Text } from 'react-native'`)).toEqual(['Text'])
    expect(unscaled(`import {\n  TextInput as Field,\n} from 'react-native'`)).toEqual(['TextInput'])
    expect(unscaled(`import * as RN from 'react-native'`)).toEqual(['the whole module'])
    expect(unscaled(`import { Text } from "react-native"`)).toEqual(['Text'])
    expect(unscaled(`import RN from 'react-native'`)).toEqual(['the whole module'])
    expect(unscaled(`import RN, { View } from 'react-native'`)).toEqual(['the whole module'])
    expect(unscaled(`export { Text, View } from 'react-native'`)).toEqual(['Text'])
    expect(unscaled(`export * from 'react-native'`)).toEqual(['the whole module'])
    expect(unscaled(`const { Text: Label } = require('react-native')`)).toEqual(['Text'])
    expect(unscaled(`const RN = require("react-native")\n<RN.Text />`)).toEqual(['the whole module'])
    expect(unscaled(`const Field = require('react-native').TextInput`)).toEqual(['TextInput'])
    expect(unscaled(`import { Swipeable, TextInput } from 'react-native-gesture-handler'`)).toEqual(['TextInput'])
    expect(unscaled(`<Animated.Text />`)).toEqual(['Animated.Text'])
    expect(unscaled(`import { View, type TextStyle, TextInputProps } from 'react-native'`)).toEqual([])
    expect(unscaled(`import type { Text } from 'react-native'`)).toEqual([])
    expect(unscaled(`export type { TextProps } from 'react-native'`)).toEqual([])
    expect(unscaled(`const { AppState } = require('react-native') as typeof import('react-native')`)).toEqual([])
    expect(unscaled(`return (require('react-native') as typeof import('react-native')).AppState`)).toEqual([])
  })

  it('no screen or component draws text the setting cannot reach', () => {
    const files = [...sources('app'), ...sources('components'), ...sources('contexts'), ...sources('hooks'), ...sources('lib')]
    expect(files.length).toBeGreaterThan(150)
    // lib/ is read too: a helper there could hand out react-native's.
    expect(files).toContain('lib/wallclock.ts')
    const offenders = files
      .filter((path) => path !== 'components/ui/Text.tsx')
      .flatMap((path) => unscaled(readFileSync(join(mobile, path), 'utf8')).map((what) => `${path}: ${what}`))
    expect(offenders).toEqual([])
  })
})
