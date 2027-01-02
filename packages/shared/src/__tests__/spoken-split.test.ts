/** The rule for "and" (../spoken/split.ts). */
import { describe, expect, it } from 'vitest'
import { splitItems } from '../spoken/split'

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
    ['milk, eggs, & bread', ['Milk', 'Eggs', 'Bread']],
    ['milk, eggs &', ['Milk', 'Eggs']],
    // Being polite is not an item.
    ['some milk please', ['Some milk']],
    ['milk and eggs, please.', ['Milk', 'Eggs']],
    ['please', []],
    ['pleaser and milk', ['Pleaser', 'Milk']],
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
    // A name that was found is used up: the next "and" is looked at afresh.
    ['half and half and half a pound of butter', ['Half and half', 'Half a pound of butter']],
    // What a product is free of is not something to buy.
    ['peanut and tree nut free granola', ['Peanut and tree nut free granola']],
    ['nut and dairy free cookies', ['Nut and dairy free cookies']],
    ['milk and nut and dairy-free cookies and tea', ['Milk', 'Nut and dairy-free cookies', 'Tea']],
    ['egg and milk free bread', ['Egg and milk free bread']],
    ['fat and sugar free yogurt', ['Fat and sugar free yogurt']],
    ['dairy and gluten free bread', ['Dairy and gluten free bread']],
    ['wheat and dairy free crackers', ['Wheat and dairy free crackers']],
    // What is mostly bought by itself is an item of its own.
    ['milk and gluten free bread', ['Milk', 'Gluten free bread']],
    ['fish and gluten free bread', ['Fish', 'Gluten free bread']],
    ['sugar and dairy free chocolate', ['Sugar', 'Dairy free chocolate']],
    ['ground wheat and gluten free bread', ['Ground wheat', 'Gluten free bread']],
    ['organic nut and soy free bars', ['Organic nut and soy free bars']],
    ['sugar-free and gluten-free cookies', ['Sugar-free and gluten-free cookies']],
    ['nut, dairy and gluten free bread, milk', ['Nut, dairy and gluten free bread', 'Milk']],
    ['nut, dairy, and gluten free bread', ['Nut, dairy, and gluten free bread']],
    // It belongs to a list that has begun with something that is only that. Without one it is an item, and the answer says the number.
    ['nut, milk and egg free cake', ['Nut, milk and egg free cake']],
    ['nut, milk, and egg free cake', ['Nut, milk, and egg free cake']],
    ['egg, milk and gluten free bread', ['Egg, milk and gluten free bread']],
    ['gluten and milk and egg free bread', ['Gluten and milk and egg free bread']],
    ['tea, nut, sugar, milk and egg free cake and jam', ['Tea', 'Nut, sugar, milk and egg free cake', 'Jam']],
    ['milk and egg free bread', ['Milk', 'Egg free bread']],
    ['milk, egg and gluten free bread', ['Milk', 'Egg and gluten free bread']],
    ['nut bread, milk and egg free cake', ['Nut bread', 'Milk', 'Egg free cake']],
    ['nut, milk and egg', ['Nut', 'Milk', 'Egg']],
    // Before a comma a word that can also be bought is an item, as long as the list has not begun.
    ['sesame, nut and egg free cake', ['Sesame', 'Nut and egg free cake']],
    ['nut, oat milk and egg free cake', ['Nut', 'Oat milk', 'Egg free cake']],
    ['apples and gluten free bread', ['Apples', 'Gluten free bread']],
    ['almond milk and gluten free bread', ['Almond milk', 'Gluten free bread']],
    ['milk, eggs and gluten free bread', ['Milk', 'Eggs', 'Gluten free bread']],
    ['milk and some free range eggs', ['Milk', 'Some free range eggs']],
    ['milk and free range eggs', ['Milk', 'Free range eggs']],
    ['peanut and jelly', ['Peanut', 'Jelly']],
    // Amounts.
    ['a pound and a half of ground beef', ['A pound and a half of ground beef']],
    ['a pound and a quarter of ham and milk', ['A pound and a quarter of ham', 'Milk']],
    ['two pounds of beef, a pound and a half', ['Two pounds of beef', 'A pound and a half']],
    ['a dozen and a half eggs', ['A dozen and a half eggs']],
    ['a dozen and two lemons', ['A dozen', 'Two lemons']],
    ['a dozen and milk', ['A dozen', 'Milk']],
    ['two and three quarters pounds of ham', ['Two and three quarters pounds of ham']],
    ['one hundred and fifty grams of cheese', ['One hundred and fifty grams of cheese']],
    ['a hundred and fifty grams of flour and tea', ['A hundred and fifty grams of flour', 'Tea']],
    ['two thousand and five hundred grams of rice', ['Two thousand and five hundred grams of rice']],
    ['two eggs and twenty napkins', ['Two eggs', 'Twenty napkins']],
    ['.5 lb ham', ['.5 lb ham']],
    ['eggs, .5 lb ham and 0.5 l milk', ['Eggs', '.5 lb ham', '0.5 l milk']],
    ['. milk', ['Milk']],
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
