/**
 * The demo household is in development builds only (issue #258). Two files load it, behind __DEV__. This runs the app's
 * own Metro transformer on them as for a release, and looks at what is left to load.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const LOADERS = ['app/onboarding/index.tsx', 'components/sync/syncRuntime.ts']
const DEMO = /(^|\/)demo\//

const appRequire = createRequire(join(ROOT, 'package.json'))
interface Worker {
  transform(config: object, root: string, file: string, source: Buffer, options: object): Promise<{ dependencies: { name: string }[] }>
}

/** What Metro would load for this file. */
async function loads(file: string, source: string, dev: boolean): Promise<string[]> {
  const config = appRequire('expo/metro-config').getDefaultConfig(ROOT) as { transformerPath: string; transformer: object }
  const worker = appRequire(config.transformerPath) as Worker
  const result = await worker.transform({ ...config.transformer }, ROOT, file, Buffer.from(source), {
    dev,
    minify: false,
    platform: 'ios',
    type: 'module',
    hot: false,
    inlinePlatform: true,
    inlineRequires: false,
    nonInlinedRequires: [],
    experimentalImportSupport: false,
    unstable_transformProfile: 'hermes-stable',
    unstable_disableES6Transforms: false,
    customTransformOptions: {},
  })
  return result.dependencies.map((d) => d.name)
}
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

describe('the demo household in a release', () => {
  it('is loaded by no other file', () => {
    const users = ['app', 'components', 'contexts', 'hooks', 'lib', 'theme', 'index.ts']
      .flatMap((dir) => (dir.endsWith('.ts') ? [dir] : readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${String(f).replace(/\\/g, '/')}`)))
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !DEMO.test(f))
      .filter((f) => /['"`][^'"`\n]*\/demo\//.test(read(f)))
    expect(users.sort()).toEqual(LOADERS)
    // expo-router makes a screen of every file in app/, whatever is in it.
    expect(readdirSync(join(ROOT, 'app'), { recursive: true }).filter((f) => /demo/i.test(String(f)))).toEqual([])
  })

  it.each(LOADERS)('%s loads it in a development build, and not in a release', async (file) => {
    const release = await loads(file, read(file), false)
    expect(release.filter((name) => DEMO.test(name))).toEqual([])
    expect(release.length).toBeGreaterThan(5)
    expect((await loads(file, read(file), true)).filter((name) => DEMO.test(name))).toHaveLength(1)
  }, 60_000)

  it('and a load without __DEV__ would be found', async () => {
    const [file] = LOADERS
    const release = await loads(file, `${read(file)}\nvoid require('../../lib/demo/household')\n`, false)
    expect(release).toContain('../../lib/demo/household')
  }, 60_000)
})
