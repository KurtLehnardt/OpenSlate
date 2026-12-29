/** Where the pasted key may be, read from the source (docs/specs/recipe-ideas.md, 10.4). The journey ai-settings.test.tsx sees the same on the running screen. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../..')
const read = (f: string) =>
  readFileSync(join(ROOT, f), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
const SCREEN = 'app/settings/ai.tsx'
const FILES = [SCREEN, 'components/ai/AiConsentSheet.tsx', 'components/ai/ProviderPicker.tsx', 'components/ai/OwnAddressField.tsx', 'components/ai/aiRuntime.ts', 'hooks/useAiParent.ts', 'hooks/useAiPlan.ts', 'hooks/useAiSettingsRow.ts', 'components/meals/PlanAiPanel.tsx']

describe('the AI settings', () => {
  it.each(FILES)('%s has no React Query, no console, no route parameters and no browser inside the app', (file) => {
    expect(read(file)).not.toMatch(/react-query|useMutation|queryClient|console\.|setParams|useLocalSearchParams|expo-web-browser|expo-clipboard|AsyncStorage/)
  })

  it('the pasted key is in the field, in the one call that saves it and in the check for an empty field', () => {
    const uses = read(SCREEN)
      .split('\n')
      .filter((line) => /\bpasted\b/.test(line))
      .map((line) => line.trim())
    expect(uses).toEqual([
      "const [pasted, setPasted] = useState('')",
      'const result = await saveAiKey(to, pasted)',
      'value={pasted}',
      "{button('Save key', () => void saveKey(), 'primary', busy !== null || to === null || unsaved || pasted.trim() === '')}",
    ])
  })

  it('only saveAiKey saves a key, because it takes an old choice of the provider back first', () => {
    const files = ['app', 'components', 'hooks', 'lib'].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true }).map((f) => join(dir, String(f))))
    expect(files).toContain(SCREEN)
    const callers = files.filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testing/.test(f) && /\baiKeys\s*\.\s*save\b/.test(read(f)))
    expect(callers).toEqual(['components/ai/aiRuntime.ts'])
  })

  it('the field hides what is in it and is not offered to a password manager or the keyboard', () => {
    const field = /<TextInput[\s\S]*?\/>/.exec(read(SCREEN))![0]
    for (const prop of ['secureTextEntry', 'autoCorrect={false}', 'spellCheck={false}', 'textContentType="none"', 'autoComplete="off"', 'autoCapitalize="none"']) expect(field).toContain(prop)
  })
})
