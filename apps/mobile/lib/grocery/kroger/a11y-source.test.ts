/**
 * Source checks for the Kroger screens: the design rules that a unit test cannot see on a
 * device. Labels and roles on every control, 44 point targets, PIN gate on settings, theme
 * tokens, no cut-off product text and no cropped pictures.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../../..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

const SCREENS = ['app/settings/grocery.tsx', 'app/settings/labs.tsx', 'app/grocery/kroger-send.tsx', 'components/grocery/ProductMatchRow.tsx', 'components/grocery/ProductImage.tsx']

/** The text of each <TouchableOpacity ...> element, opening tag to closing tag. */
function touchables(src: string): string[] {
  const out: string[] = []
  let at = 0
  for (;;) {
    const start = src.indexOf('<TouchableOpacity', at)
    if (start < 0) return out
    const end = src.indexOf('</TouchableOpacity>', start)
    out.push(src.slice(start, end < 0 ? start + 800 : end))
    at = end < 0 ? start + 17 : end
  }
}

describe('Kroger screens: accessibility and design rules', () => {
  it.each(SCREENS)('%s: every button has a role and a spoken label', (file) => {
    for (const t of touchables(read(file))) {
      expect(t, `${file}: ${t.slice(0, 80)}`).toMatch(/accessibilityRole=/)
      expect(t, `${file}: ${t.slice(0, 80)}`).toMatch(/accessibilityLabel=/)
    }
  })

  it('the text fields have spoken labels', () => {
    const src = read('app/settings/grocery.tsx')
    const inputs = src.split('<TextInput').slice(1)
    expect(inputs.length).toBe(3)
    for (const i of inputs) expect(i.slice(0, i.indexOf('/>'))).toMatch(/accessibilityLabel=/)
  })

  it('the secret field hides what is typed', () => {
    const src = read('app/settings/grocery.tsx')
    const at = src.indexOf('accessibilityLabel="Kroger client secret"')
    expect(src.slice(at - 600, at)).toMatch(/secureTextEntry/)
  })

  it.each(['app/settings/grocery.tsx', 'app/settings/labs.tsx'])('%s is behind the admin PIN, for entering and for each change', (file) => {
    const src = read(file)
    expect(src).toMatch(/useAdminGate\(/)
    expect(src).toMatch(/requireAdminAccess\(/)
  })

  it.each(SCREENS)('%s: no colour literals, only theme tokens', (file) => {
    expect(read(file)).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it.each(['app/settings/grocery.tsx', 'app/grocery/kroger-send.tsx', 'components/grocery/ProductMatchRow.tsx'])('%s: targets are at least 44 points', (file) => {
    expect(read(file)).toMatch(/MIN_TAP_TARGET/)
  })

  it('product text is never cut short', () => {
    expect(read('components/grocery/ProductMatchRow.tsx')).not.toMatch(/numberOfLines|ellipsizeMode/)
  })

  it('product pictures are uncropped, with nothing over them, and not cached on disk', () => {
    const src = read('components/grocery/ProductImage.tsx')
    expect(src).toMatch(/contentFit="contain"/)
    expect(src).toMatch(/cachePolicy="memory"/)
    expect(src).not.toMatch(/blurRadius|tintColor|contentFit="cover"/)
  })

  it('any Modal the Kroger screens open goes through usePresented (none is used today)', () => {
    for (const file of SCREENS) {
      const src = read(file)
      if (/<Modal\b/.test(src)) expect(src, file).toMatch(/usePresented\(/)
    }
  })

  it('the send screen never calls a checkout address and offers the cart page only', () => {
    const src = read('app/grocery/kroger-send.tsx')
    expect(src).not.toMatch(/\/checkout/i)
    expect(src).toMatch(/KROGER_CART_URL/)
  })

  it('the send button names the count and nothing is sent before the confirmation alert', () => {
    const src = read('app/grocery/kroger-send.tsx')
    expect(src).toMatch(/cartButtonLabel\(count\)/)
    const sendFn = src.slice(src.indexOf('const send = useCallback'), src.indexOf('const body = ()'))
    expect(sendFn.indexOf('Alert.alert')).toBeGreaterThan(-1)
    expect(sendFn.indexOf('Alert.alert')).toBeLessThan(sendFn.indexOf('addToCart'))
  })

  it('searching starts only from a button press, never on mount', () => {
    const src = read('app/grocery/kroger-send.tsx')
    expect(src).not.toMatch(/useEffect\([^)]*search\(/)
    expect(src).toMatch(/onPress=\{search\}/)
  })

  it('the entry point is on shopping lists through decideEntry', () => {
    expect(read('components/lists/ListDetail.tsx')).toMatch(/decideEntry\(/)
    expect(read('app/(tabs)/more/index.tsx')).toMatch(/krogerLabsOn/)
  })
})
