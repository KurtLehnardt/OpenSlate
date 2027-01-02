// @vitest-environment jsdom
/**
 * A meal cell on a phone is about 80pt wide. A name of one long word shrinks to fit instead of breaking in the
 * middle ("Quesadill / as"), and the cell keeps less room at its sides.
 */
import { createElement as h } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { THEMES } from '../../theme/themes'

const state = vi.hoisted(() => ({ bp: 'compact' }))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: THEMES.light.palette }),
  withAlpha: (c: string) => c,
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 402, breakpoint: state.bp }) }))
vi.mock('../household/MemberAvatarStack', () => ({ MemberAvatarStack: () => null }))

const { MealCell } = await import('./MealCell')

function cell(title: string, bp = 'compact') {
  state.bp = bp
  const { host } = mount(
    h(MealCell, {
      dishes: [{ id: '1', title, problem: null, repeat: false }],
      date: '2027-01-04',
      dayLabel: 'Monday 4 January',
      mealType: 'breakfast',
      categoryName: 'Breakfast',
      stripeColor: '#000000',
      onAddMeal: () => {},
      onOpenMeal: () => {},
    })
  )
  const name = Array.from(host.querySelectorAll('span')).find((s) => s.textContent === title)!
  const box = JSON.parse(host.querySelector('[role="button"]')!.getAttribute('data-style')!)
  return { lines: name.getAttribute('data-lines'), fit: name.getAttribute('data-fit'), box }
}

describe('a meal name on a phone', () => {
  it('of one short word stays on one line and shrinks to fit', () => {
    const { lines, fit } = cell('Quesadillas')
    expect(lines).toBe('1')
    expect(fit).toBe('')
  })

  it('of one long word is not shrunk: iOS has no lower limit of its own to stop at', () => {
    const { lines, fit } = cell('Spaghettibolognese')
    expect(lines).toBe('2')
    expect(fit).toBeNull()
  })

  it('of more words may take two lines at its usual size', () => {
    const { lines, fit } = cell('Overnight oats')
    expect(lines).toBe('2')
    expect(fit).toBeNull()
  })

  it('has 4pt at each side of the cell', () => {
    expect(cell('Toast').box.paddingHorizontal).toBe(4)
  })

  it('is as it was on a wider screen', () => {
    const { lines, fit, box } = cell('Quesadillas', 'medium')
    expect(lines).toBe('2')
    expect(fit).toBeNull()
    expect(box.paddingHorizontal).toBeUndefined()
    expect(box.padding).toBe(8)
  })
})
