/**
 * Queries over what is on screen: the visible part of the rendered app.
 * A screen the router keeps mounted under the top one (or an inactive tab) is
 * `hidden`, and everything inside it is ignored, as VoiceOver would.
 *
 * Text matches are exact after trimming and collapsing whitespace (a RegExp
 * matches anywhere). Labels are accessibilityLabel values.
 */
export type Matcher = string | RegExp

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const matches = (value: string | null | undefined, m: Matcher) => (typeof m === 'string' ? norm(value) === norm(m) : m.test(norm(value)))
export const describeMatcher = (m: Matcher) => (typeof m === 'string' ? JSON.stringify(m) : String(m))

export const isHidden = (el: Element) => el.closest('[hidden]') !== null

const PRESSABLE = '[role="button"],[role="radio"],[role="checkbox"],[role="tab"],[role="link"],[role="menuitem"],[role="switch"],[data-switch-label]'

export interface Screen {
  /** All visible text, in document order, joined by single spaces. */
  text(): string
  /** True when the visible text contains `m` (a substring for strings). */
  has(m: Matcher): boolean
  getByText(m: Matcher): HTMLElement
  queryByText(m: Matcher): HTMLElement | null
  getAllByText(m: Matcher): HTMLElement[]
  getByLabel(m: Matcher): HTMLElement
  queryByLabel(m: Matcher): HTMLElement | null
  getAllByLabel(m: Matcher): HTMLElement[]
  getByTestId(id: string): HTMLElement
  queryByTestId(id: string): HTMLElement | null
  /** Visible pressable elements (buttons, radios, switches...), by label or text. */
  getAllPressable(m?: Matcher): HTMLElement[]
  /** Labels of the visible buttons, for error messages and debugging. */
  buttons(): string[]
}

export function visibleText(root: Element): string {
  const out: string[] = []
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = norm(node.textContent)
      if (t) out.push(t)
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    if (el.hasAttribute('hidden')) return
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const v = norm((el as HTMLInputElement).value)
      if (v) out.push(v)
      return
    }
    el.childNodes.forEach(walk)
  }
  walk(root)
  return out.join(' ')
}

export function createScreen(root: () => HTMLElement): Screen {
  const all = (selector: string) => Array.from(root().querySelectorAll<HTMLElement>(selector)).filter((el) => !isHidden(el))

  const byText = (m: Matcher) => {
    const hits = all('*').filter((el) => el.tagName !== 'INPUT' && matches(el.textContent, m))
    // The innermost elements only: a row matching "Milk" also contains the span that does.
    return hits.filter((el) => !hits.some((other) => other !== el && el.contains(other)))
  }
  const byLabel = (m: Matcher) => all('[aria-label]').filter((el) => matches(el.getAttribute('aria-label'), m))
  const one = (list: HTMLElement[], what: string): HTMLElement => {
    if (list.length === 1) return list[0]
    if (list.length === 0) throw new Error(`Nothing on screen matches ${what}.\nVisible text: ${visibleText(root()).slice(0, 1500)}\nButtons: ${screen.buttons().join(' | ')}`)
    throw new Error(`${list.length} elements match ${what}; make the query more specific.`)
  }

  const screen: Screen = {
    text: () => visibleText(root()),
    has: (m) => (typeof m === 'string' ? visibleText(root()).includes(norm(m)) : m.test(visibleText(root()))),
    getByText: (m) => one(byText(m), `text ${describeMatcher(m)}`),
    queryByText: (m) => byText(m)[0] ?? null,
    getAllByText: byText,
    getByLabel: (m) => one(byLabel(m), `label ${describeMatcher(m)}`),
    queryByLabel: (m) => byLabel(m)[0] ?? null,
    getAllByLabel: byLabel,
    getByTestId: (id) => one(all(`[data-testid="${id}"]`), `testID ${JSON.stringify(id)}`),
    queryByTestId: (id) => all(`[data-testid="${id}"]`)[0] ?? null,
    getAllPressable: (m) => {
      const pressables = all(PRESSABLE)
      if (m === undefined) return pressables
      const byLabelHits = pressables.filter((el) => matches(el.getAttribute('aria-label') ?? el.getAttribute('data-switch-label'), m))
      if (byLabelHits.length > 0) return byLabelHits
      // No label: the pressable around a visible text.
      const around = new Set<HTMLElement>()
      for (const el of byText(m)) {
        const p = el.closest<HTMLElement>(PRESSABLE)
        if (p && !isHidden(p)) around.add(p)
      }
      return [...around]
    },
    buttons: () => all(PRESSABLE).map((el) => el.getAttribute('aria-label') ?? el.getAttribute('data-switch-label') ?? norm(el.textContent)),
  }
  return screen
}
