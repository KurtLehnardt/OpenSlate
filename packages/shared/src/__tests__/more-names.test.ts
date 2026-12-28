import { describe, expect, it } from 'vitest'
import { ALLERGEN_ALIASES, ALLERGEN_SAFE_FORMS, createAnalyzer } from '../meal-planner/analyze'
import { foodRules, whyLeftOut, type FoodConstraints } from '../meal-planner/eligibility'
import { wordsIn } from '../meal-planner/foods'
import { MORE_MEAT, MORE_NAMES, STAND_INS } from '../meal-planner/more-names'
import { scanDiet } from '../recipe-import/diet'

const analyzer = createAnalyzer([])
/** Whether the planner leaves out one of the family's own recipes, with this line or this title. */
const leftOut = (rules: FoodConstraints, line: string, title = 'Supper') => {
  const recipe = { id: 'r', title, ingredients: ['1 lb carrots', line] }
  return whyLeftOut('r', recipe, analyzer.analyzeRecipe(recipe), { ...foodRules(rules), includeTags: [] }, analyzer) !== null
}
const without = (name: string): FoodConstraints => ({ excludeIngredients: [name] })
const wrong = (rules: FoodConstraints, lines: readonly string[], want: boolean) => lines.filter((l) => leftOut(rules, l) !== want)

describe('added names of the allergen groups, in the planner', () => {
  it.each(Object.entries(MORE_NAMES))('%s: leaves out each name', (group, { names }) => {
    expect(wrong(without(group), names.map((n) => `1 cup ${n}`), true)).toEqual([])
  })

  it.each(Object.entries(MORE_NAMES))('%s: does not mean its exceptions', (group, { except }) => {
    // Those that hold a name of the first lists stay left out, as before: an exception cannot allow them.
    const first = ALLERGEN_ALIASES[group].map((n) => ` ${wordsIn(n).join(' ')} `)
    const only = except.filter((e) => !first.some((n) => ` ${wordsIn(e).join(' ')} `.includes(n)))
    expect(only.length === 0 && except.length > 0).toBe(false)
    expect(wrong(without(group), only.map((e) => `1 cup ${e}`), false)).toEqual([])
  })

  it.each(Object.entries(MORE_NAMES))('%s: an exception hides nothing beside it', (group, { names, except }) => {
    const beside = except.flatMap((e) => [`1 cup ${e} and ${ALLERGEN_ALIASES[group][0]}`, `1 cup ${ALLERGEN_ALIASES[group][0]} with ${e}`, `1 cup ${names[names.length - 1]}, ${e}`])
    expect(wrong(without(group), beside, true)).toEqual([])
  })

  it('neither an exception nor "vegan" allows a name of the first lists', () => {
    // As before the added names: only the safe forms of the group ("vegan cheese", "oat milk") are taken back.
    const safe = (group: string, line: string) => ALLERGEN_SAFE_FORMS[group].phrases.some((p) => ` ${wordsIn(line).join(' ')} `.includes(` ${wordsIn(p).join(' ')} `))
    for (const [group, { except }] of Object.entries(MORE_NAMES)) {
      const first = ALLERGEN_ALIASES[group].map((n) => ` ${wordsIn(n).join(' ')} `)
      const standIns = [...STAND_INS.plants, ...STAND_INS.noMeat].flatMap((w) => ALLERGEN_ALIASES[group].map((n) => `${w} ${n}`))
      const held = [...standIns, ...except.filter((e) => first.some((n) => ` ${wordsIn(e).join(' ')} `.includes(n)))].filter((l) => !safe(group, l))
      expect(held.length).toBeGreaterThan(10)
      expect([group, wrong(without(group), held.map((n) => `1 cup ${n}`), true)]).toEqual([group, []])
    }
    expect(wrong(without('milk'), ['1 plant milk latte', '1 cup vegan parmesan', '1 cup vegan ice cream', '1 slice vegan cheesecake'], true)).toEqual([])
    expect(wrong(without('fish'), ['1 lb vegan salmon', '1 can vegetarian tuna'], true)).toEqual([])
  })

  it('has no exception without a name of its list in it, which would do nothing', () => {
    const idle = [...Object.values(MORE_NAMES), MORE_MEAT].flatMap(({ names, except }) => except.filter((e) => !names.some((n) => ` ${wordsIn(e).join(' ')} `.includes(` ${wordsIn(n).join(' ')} `))))
    expect(idle).toEqual([])
  })
})

describe('good recipes that a family must not lose', () => {
  it('a title with a name that means something else there', () => {
    const titles: [string, string, string][] = [['shellfish', 'Uni Student Pasta', 'Uni Pasta'], ['fish', 'Sole Survivor Chili', 'Sole with Lemon'], ['fish', 'Pike Street Beans', 'Baked Pike'], ['milk', 'Latte Art Cookies', 'Iced Latte']]
    for (const [group, kept, out] of titles) expect([kept, leftOut(without(group), '1 onion', kept), leftOut(without(group), '1 onion', out), leftOut(without(group), '1 onion', `${kept} and ${out}`)]).toEqual([kept, false, true, true])
  })

  it('half of something is not half and half', () => {
    const lines = ['1 cup pecan halves', 'Juice of half a lemon', '1 cucumber, cut in half', '2 chicken breast halves', '1/2 onion, halved', '1 half onion']
    expect(wrong(without('dairy'), lines, false)).toEqual([])
    expect(wrong({ dietaryRestrictions: ['vegan'] }, lines.filter((l) => !l.includes('chicken')), false)).toEqual([])
    expect(leftOut(without('dairy'), '1 onion', 'Half-Hour Chili')).toBe(false)
    expect(wrong(without('dairy'), ['1 cup half and half', '1 cup half & half', '1 cup half-and-half', '1 cup half n half', '1 cup half half'], true)).toEqual([])
  })

  it.each<[string, FoodConstraints, string[]]>([
    ['gluten', without('gluten'), ['2 cups masa harina', '1 cup harina de maiz', '1 cup harina de maíz', '1 cup harina de arroz', '1 cup harina de coco', '1 cup harina P.A.N.', '1 cup farine de riz', '1 cup farine de sarrasin']],
    ['milk', without('milk'), ['1 cup leche de coco', '1 cup lait de coco', '1 oat latte', '1 soy milk latte', '1/2 cup vegan toffee', '1 vegan quesadilla', '2 tbsp vegan nutella']],
    ['vegan', { dietaryRestrictions: ['vegan'] }, ['1 cup leche de coco', '1 oat latte', '1/2 cup vegan toffee', '2 tbsp vegan nutella', '1 cup frijoles sin carne', '1 lb vegetarian birria']],
    ['vegetarian', { dietaryRestrictions: ['vegetarian'] }, ['1 can chili sin carne', '1 cup carne de soja', '1 vegetarian pollo']],
    ['tree nut', without('tree nut'), ['1/2 tsp noix de muscade', '1 pinch nuez moscada', '1 cup noix de coco', '1 noix de beurre', '1 water chestnut']],
    ['nuts', without('nuts'), ['1/2 tsp nutmeg', '1 cup coconut', '1 butternut squash', '2 tbsp sunflower seeds']],
  ])('%s: foreign words and stand-ins', (_, rules, lines) => {
    expect(wrong(rules, lines, false)).toEqual([])
  })

  it.each<[string, FoodConstraints, string[]]>([
    ['gluten', without('gluten'), ['2 cups harina', '2 cups harina de trigo', '2 cups farine de blé', '2 cups Mehl', '1 cup masa harina and flour']],
    ['milk', without('milk'), ['1 cup leche', '1 cup lait', '1 latte', '1/2 cup toffee', '1 quesadilla', '2 tbsp nutella', '1 cup leche de coco, 1 cup leche', '1 oat latte with cream']],
    ['vegetarian', { dietaryRestrictions: ['vegetarian'] }, ['1 lb carne asada', '1 lb pollo', '1 can chili con carne', '1 cup carne de soja con pollo']],
    ['tree nut', without('tree nut'), ['1 cup noix', '1 cup nueces', '1 cup noix de cajou']],
  ])('%s: the food itself stays left out', (_, rules, lines) => {
    expect(wrong(rules, lines, true)).toEqual([])
  })

  it('"sin carne" does not take the tags of an imported recipe away', () => {
    expect(scanDiet(['Chili sin carne', '1 can beans'])).toMatchObject({ blocksVegetarian: false, blocksVegan: false })
    expect(scanDiet(['Chili con carne', '1 can beans'])).toMatchObject({ blocksVegetarian: true, blocksVegan: true })
  })
})

describe('keto, in the planner', () => {
  const keto = (line: string) => {
    const recipe = { id: 'r', title: 'Supper', ingredients: ['1 lb carrots', line], tags: ['keto'] }
    return whyLeftOut('r', recipe, analyzer.analyzeRecipe(recipe), foodRules({ dietaryRestrictions: ['keto'] }), analyzer) !== null
  }

  it('leaves out more names for corn and potatoes', () => {
    for (const line of ['1 cup polenta', '1 cup grits', '1 cup corn', '2 hash browns']) expect([line, keto(line)]).toEqual([line, true])
    for (const line of ['1 cup cauliflower grits', '2 zucchini hash browns']) expect([line, keto(line)]).toEqual([line, false])
  })

  it('leaves a little fruit to the person who set the tag, as before', () => {
    for (const line of ['1 mango', '1 cup grapes', '6 dates', '1 cup pineapple', '1 yam']) expect([line, keto(line)]).toEqual([line, false])
  })
})
