/**
 * Every Text and TextInput is the app's own (components/ui/Text), so the text
 * size setting (#255) reaches it. A new screen that imports react-native's
 * would stay small beside the rest.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const mobile = resolve(import.meta.dirname, '../..')

function sources(dir: string): string[] {
  return readdirSync(join(mobile, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) return path === 'components/testing' ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** What a file takes from react-native that would draw unscaled text. */
function unscaled(source: string): string[] {
  const found: string[] = []
  for (const [, clause] of source.matchAll(/^import\s+([^'";]*?)\s+from\s+'react-native'/gm)) {
    // `import type` draws nothing.
    if (clause.startsWith('type ')) continue
    if (clause.includes('* as ')) found.push('the whole module')
    const names = clause.match(/\{([^}]*)\}/)?.[1].split(',') ?? []
    for (const name of names.map((n) => n.trim().split(/\s+as\s+/)[0])) {
      if (name === 'Text' || name === 'TextInput') found.push(name)
    }
  }
  if (/\bAnimated\.Text\b/.test(source)) found.push('Animated.Text')
  return found
}

describe('unscaled text', () => {
  it('the check sees the ways in', () => {
    expect(unscaled(`import { View, Text } from 'react-native'`)).toEqual(['Text'])
    expect(unscaled(`import React, {\n  TextInput as Field,\n} from 'react-native'`)).toEqual(['TextInput'])
    expect(unscaled(`import * as RN from 'react-native'`)).toEqual(['the whole module'])
    expect(unscaled(`<Animated.Text />`)).toEqual(['Animated.Text'])
    expect(unscaled(`import { View, type TextStyle, TextInputProps } from 'react-native'`)).toEqual([])
    expect(unscaled(`import type { Text } from 'react-native'`)).toEqual([])
  })

  it('no screen or component draws text the setting cannot reach', () => {
    const files = [...sources('app'), ...sources('components'), ...sources('contexts'), ...sources('hooks')]
    expect(files.length).toBeGreaterThan(150)
    const offenders = files
      .filter((path) => path !== 'components/ui/Text.tsx')
      .flatMap((path) => unscaled(readFileSync(join(mobile, path), 'utf8')).map((what) => `${path}: ${what}`))
    expect(offenders).toEqual([])
  })
})
