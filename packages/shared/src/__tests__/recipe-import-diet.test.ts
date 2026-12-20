import { describe, it, expect } from 'vitest'
import { suggestTags } from '../recipe-import'

/**
 * Diet claims fail closed. Every line below is a literal string, run through
 * suggestTags as the only interesting ingredient of a recipe whose title claims
 * "Vegan Vegetarian": a blocking line must remove both tags (or only Vegan), a
 * plant form must keep them.
 */
const tagsFor = (line: string) =>
  suggestTags({ title: 'Vegan Vegetarian Plate', ingredients: ['1 cup rice', '1 onion, chopped', line, '1 tsp salt'], steps: ['Cook everything together.'] })

const blocksBoth = (line: string) => {
  const t = tagsFor(line)
  expect(t, line).not.toContain('Vegetarian')
  expect(t, line).not.toContain('Vegan')
}
const blocksVeganOnly = (line: string) => {
  const t = tagsFor(line)
  expect(t, line).not.toContain('Vegan')
  expect(t, line).toContain('Vegetarian')
}
const passes = (line: string) => {
  const t = tagsFor(line)
  expect(t, line).toContain('Vegan')
  expect(t, line).toContain('Vegetarian')
}

/** The word lists of the earlier regex implementation, written out literally (singular and plural). */
const OLD_MEAT_FISH_TERMS = [
  'chicken', 'beef', 'pork', 'bacon', 'sausage', 'sausages', 'turkey', 'ham', 'lamb', 'steak', 'steaks', 'veal', 'duck',
  'goose', 'quail', 'rabbit', 'venison', 'bison', 'pheasant', 'brisket', 'ribs', 'short rib', 'short ribs',
  'sirloin', 'ribeye', 'rib eye', 'rib-eye', 'tenderloin', 'filet mignon', 't-bone', 't bone',
  'porterhouse', 'chuck', 'oxtail', 'hamburger', 'burger patty', 'burger patties', 'beef patty', 'beef patties',
  'pot roast', 'roast beef', 'roast pork', 'roast chicken', 'roast lamb', 'roast turkey',
  'chuck roast', 'rib roast', 'prime roast', 'sirloin roast', 'pork roast', 'beef roast', 'lamb roast', 'shoulder roast', 'arm roast', 'rump roast',
  'pulled pork',
  'pepperoni', 'salami', 'prosciutto', 'chorizo', 'pancetta', 'bratwurst', 'kielbasa', 'andouille',
  'mortadella', 'bologna', 'pastrami', 'corned beef', 'frankfurter', 'frankfurters', 'hot dog', 'hot dogs', 'jerky', 'lardon', 'lardons',
  'meatball', 'meatballs', 'meatloaf', 'meat', 'mince', 'minced beef', 'minced pork', 'minced lamb',
  'ground meat', 'ground beef', 'ground pork', 'ground lamb', 'ground turkey', 'ground chicken', 'ground chuck', 'ground sirloin',
  'drumstick', 'drumsticks', 'chicken wing', 'chicken wings', 'liver', 'foie gras', 'bone marrow', 'bone broth', 'chicken bouillon', 'beef bouillon',
  'chicken stock', 'chicken broth', 'beef stock', 'beef broth', 'fish stock', 'fish broth', 'meat stock', 'meat broth',
  'salmon', 'tuna', 'shrimp', 'prawn', 'prawns', 'cod', 'tilapia', 'fish', 'crab', 'lobster', 'anchovy', 'anchovies',
  'scallop', 'scallops', 'clam', 'clams', 'mussel', 'mussels', 'halibut', 'trout', 'sardine', 'sardines', 'oyster', 'oysters', 'haddock', 'mahi',
  'swordfish', 'calamari', 'squid', 'octopus', 'seafood', 'shellfish', 'crawfish', 'crayfish', 'eel',
  'bass', 'snapper', 'catfish', 'mackerel', 'herring', 'sole', 'flounder', 'perch', 'pollock', 'bonito',
  'dashi', 'katsuobushi', 'caviar', 'roe', 'worcestershire', 'fish sauce', 'oyster sauce', 'shrimp paste',
  'gelatin', 'gelatine', 'lard', 'suet', 'tallow', 'schmaltz', 'marshmallow', 'marshmallows', 'rennet', 'isinglass',
]
const OLD_ANIMAL_TERMS = [
  'egg', 'eggs', 'egg white', 'egg whites', 'yolk', 'yolks', 'milk', 'butter', 'cheese', 'cream', 'cream cheese', 'creme fraiche',
  'yogurt', 'yoghurt', 'kefir', 'honey', 'mayo', 'mayonnaise', 'parmesan', 'ghee', 'whey', 'buttermilk',
  'sour cream', 'casein', 'custard', 'mozzarella', 'cheddar', 'feta', 'ricotta', 'paneer', 'half and half',
  'half-and-half', 'ice cream', 'curd', 'curds', 'creamer', 'collagen',
]

describe('every term the earlier regex lists blocked still blocks', () => {
  for (const term of OLD_MEAT_FISH_TERMS) {
    it(`"${term}" blocks Vegetarian and Vegan`, () => {
      blocksBoth(`1 lb ${term}`)
      blocksBoth(`2 tbsp ${term}, chopped`)
    })
  }
  for (const term of OLD_ANIMAL_TERMS) {
    it(`"${term}" blocks Vegan`, () => {
      blocksVeganOnly(`1 cup ${term}`)
    })
  }
})

describe('held-out diet lines', () => {
  const BOTH: string[] = [
    '2 lbs ground chuck', '1 standing prime rib roast', '3 lb rump roast', '2 rib eye', '2 rib-eye steaks', '1 rack of ribs',
    '2 lb pork shoulder', '1 lb flank steak', '1 skirt steak', '1 lb beef tenderloin', '4 oz pancetta, diced', '1 lb Italian sausage',
    '1 cup chicken-flavored bouillon', '2 tbsp beef drippings, melted', '1 lb venison', '1/2 lb bacon, chopped', '1 whole roast goose',
    '2 tbsp fish sauce', '1 tbsp nam pla', '1 tin anchovies in oil', '1 tsp Worcestershire sauce', '4 oz smoked salmon', '1 lb shrimp, peeled',
    '12 mussels, scrubbed', '1 packet gelatin', '1 box Jell-O', '1 tbsp lard', '1/4 cup guanciale', '1 lb mutton', '1 lb goat, cubed',
    '1/2 cup bottled Caesar dressing', '1 lb stew meat', '1 cup bone broth', '1 can tuna, drained', '1 cup dashi', '2 tbsp bonito flakes',
    '8 oz surimi', '1 tbsp shrimp paste', '1/2 cup oyster sauce', '2 slices prosciutto', '1 pkg marshmallows', '1 lb calamari rings',
  ]
  const VEGAN_ONLY: string[] = [
    '2 cage-free eggs', '2 cage free eggs, beaten', '1 cup fat-free milk', '8 oz fat free cream cheese', '1 cup sugar-free yogurt',
    '2 tbsp gluten-free butter', '2 tbsp vegetable cream cheese', '1 cup apple cheddar', '2 cups coconut custard', '2 tbsp lactose-free milk',
    '1/2 cup goat cheese', '3 egg yolks', '1 cup whole milk', '2 tbsp unsalted butter', '1/2 cup grated parmesan', '1 tbsp honey',
    '1 cup heavy cream', '1/2 cup sour cream', '2 oz halloumi, sliced', '1/4 cup mascarpone', '2 tbsp aioli', '1 cup mayo',
    '2 tbsp Nutella', '1 egg white', '1/2 cup ricotta', '1 tbsp ghee', '1 cup buttermilk', '1 scoop whey protein', '1 cup soy-free sour cream',
    '1 cup organic coconut custard', '1 cup low-fat yogurt', '1 cup free range eggs',
  ]
  const PLANT: string[] = [
    '1 cup coconut milk', '1 can coconut cream', '1 cup oat milk', '1 cup almond milk', '1 cup soy milk', '1 cup rice milk',
    '1/2 cup coconut yogurt', '2 tbsp peanut butter', '2 tbsp almond butter', '1 tsp cream of tartar', '1 cup butter beans',
    '1 eggplant, cubed', '1 butternut squash', '1 flax egg', '2 tbsp vegan butter', '1/2 cup vegan cheese, shredded', '2 tbsp vegan mayo',
    '1 cup plant based milk', '1/2 cup cashew cheese', '2 tbsp cocoa butter', '1 tbsp nutritional yeast', '1 tbsp apple butter',
    '1 cup dairy-free milk', '2 tbsp dairy free butter', '1 egg-free mayo', '1 cup cashew milk', '2 tbsp shea butter', '2 ribs celery, sliced',
    '1 celery rib', '1 head butter lettuce', '4 oz firm tofu', '1 cup vegetable broth', '2 tbsp soy sauce', '1 tsp egg replacer', '1 tbsp chia egg',
    '1 cup hemp milk', '1 tbsp sunflower seed butter', '1 can chickpeas', '1 lb mushrooms',
  ]

  it('has at least 60 lines', () => {
    expect(BOTH.length + VEGAN_ONLY.length + PLANT.length).toBeGreaterThanOrEqual(60)
  })
  for (const line of BOTH) it(`blocks both: ${line}`, () => blocksBoth(line))
  for (const line of VEGAN_ONLY) {
    it(`blocks Vegan only (or both): ${line}`, () => {
      const t = tagsFor(line)
      expect(t, line).not.toContain('Vegan')
    })
  }
  for (const line of PLANT) it(`plant form passes: ${line}`, () => passes(line))
})

describe('the same lines in steps and in structured ingredients', () => {
  it('a blocking word in a step blocks', () => {
    for (const w of ['rump roast', 'pot roast', 'prime rib', 'anchovies', 'nam pla', 'jello']) {
      const t = suggestTags({ title: 'Vegetarian Plate', ingredients: ['1 cup rice'], steps: [`Stir in the ${w} and serve.`] })
      expect(t, w).not.toContain('Vegetarian')
    }
  })
  it('structured ingredients are scanned', () => {
    const t = suggestTags({ title: 'Vegan Plate', ingredients: [{ item: 'eggs', quantity: '2', unit: '' }], steps: [] })
    expect(t).not.toContain('Vegan')
  })
})
