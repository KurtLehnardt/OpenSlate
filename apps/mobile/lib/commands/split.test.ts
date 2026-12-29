/** The rule for "and" (./split.ts). */
import { describe, expect, it } from 'vitest'
import { splitItems } from './split'

describe('splitItems', () => {
  it.each<[string, string[]]>([
    // The three of the issue.
    ['Milk and eggs', ['Milk', 'Eggs']],
    ['milk, eggs and bread', ['Milk', 'Eggs', 'Bread']],
    ['macaroni and cheese', ['Macaroni and cheese']],
    // Commas, line breaks, "and" at the edges.
    ['milk, eggs, and bread', ['Milk', 'Eggs', 'Bread']],
    ['milk; eggs\nbread', ['Milk', 'Eggs', 'Bread']],
    ['and milk and, eggs and', ['Milk', 'Eggs']],
    ['Milk AND eggs.', ['Milk', 'Eggs']],
    ['milk and and eggs', ['Milk', 'Eggs']],
    // Names that contain "and", between others.
    ['milk and mac and cheese and eggs', ['Milk', 'Mac and cheese', 'Eggs']],
    ['half and half and tea', ['Half and half', 'Tea']],
    ["Kraft Macaroni and Cheese, Ben and Jerry's", ['Kraft Macaroni and Cheese', "Ben and Jerry's"]],
    ['Ben and Jerry\u2019s and milk', ['Ben and Jerry\u2019s', 'Milk']],
    ['salt and vinegar chips and milk', ['Salt and vinegar chips', 'Milk']],
    ['salt and pepper', ['Salt', 'Pepper']],
    ['milk & cookies', ['Milk & cookies']],
    // Not in the middle of a word.
    ['sandwiches and brandy', ['Sandwiches', 'Brandy']],
    ['candy and hand soap', ['Candy', 'Hand soap']],
    ['smac and cheesecake', ['Smac', 'Cheesecake']],
    // Words that only describe what comes next.
    ['red and green peppers', ['Red and green peppers']],
    ['two red and green peppers and milk', ['Two red and green peppers', 'Milk']],
    ['milk, small and large eggs', ['Milk', 'Small and large eggs']],
    ['red wine and cheese', ['Red wine', 'Cheese']],
    ['milk and red', ['Milk', 'Red']],
    // Amounts.
    ['one and a half pounds of beef and milk', ['One and a half pounds of beef', 'Milk']],
    ['2 and 1/2 pounds of beef', ['2 and 1/2 pounds of beef']],
    ['milk and a half gallon of cream', ['Milk', 'A half gallon of cream']],
    ['1,5 l milk, 2 eggs', ['1,5 l milk', '2 eggs']],
    // Everything that was said is there, also twice.
    ['milk and milk', ['Milk', 'Milk']],
    // Words and marks.
    ['iPhone cable and BBQ sauce', ['iPhone cable', 'BBQ sauce']],
    ['  oat   milk  ', ['Oat milk']],
    ['🥛 and eggs', ['🥛', 'Eggs']],
    ['', []],
    [' , . and ; ', []],
  ])('%j', (text, items) => {
    expect(splitItems(text)).toEqual(items)
  })

  it('is quick for text that is made to be slow', () => {
    const text = 'and red and half and '.repeat(100)
    expect(splitItems(text).length).toBeGreaterThan(0)
    expect(splitItems(' ,'.repeat(1000))).toEqual([])
  })
})
