/** What the splitter makes of speech. "+" is have, "-" is "don't have", "?" is unclear, "*" is a leftover. */
import { describe, expect, it } from 'vitest'
import { chosenKey, type KnownNames } from './chosen'
import { FOODS } from './foods'
import { canAddUnclear, splitSpoken } from './spoken'

const knownOf = (...names: string[]): KnownNames => new Map(names.map((name) => [chosenKey(name), { name, uses: 1 }]))
/** "+eggs +spinach -milk" */
const read = (text: string, known?: KnownNames): string => {
  const { have, dontHave, unclear } = splitSpoken(text, known)
  return [...have.map((h) => `+${h.name}${h.note ? '*' : ''}`), ...dontHave.map((n) => `-${n}`), ...unclear.map((n) => `?${n}`)].join(' | ')
}

const groups: Record<string, Array<[string, string]>> = {
  'lists': [
    ['eggs, no milk, spinach', '+eggs | +spinach | -milk'],
    ['Eggs. No milk. Spinach.', '+eggs | +spinach | -milk'],
    ['eggs and spinach', '+eggs | +spinach'],
    ['eggs spinach cheese', '+eggs | +spinach | +cheese'],
    ['eggs, eggs, two eggs, and an egg', '+eggs'],
    ['peanut butter and jelly, salt & pepper, ice cream', '+peanut butter | +jelly | +salt | +pepper | +ice cream'],
    ['mac and cheese and half and half', '+mac and cheese | +half and half'],
    ['chicken thighs chicken breast chicken', '+chicken thighs | +chicken breast | +chicken'],
    ['mushroom soup, celery powder', '+mushroom soup | +celery powder'],
    ['', ''],
    [' , . ', ''],
  ],
  'amounts': [
    ['two cups of rice, half a cabbage, a dozen eggs, a can of black beans', '+rice | +cabbage | +eggs | +black beans'],
    ['2% milk, 1/2 pound of ground beef, 1.5 kg potatoes', '+milk | +ground beef | +potatoes'],
    ['three cloves of garlic, a head of lettuce, 500g flour', '+garlic | +lettuce | +flour'],
    ['cloves', '+cloves'],
    ['a couple of onions and lots of carrots', '+onions | +carrots'],
  ],
  'what stands around a food': [
    ["um so I've got like some eggs and uh a bit of cheese you know", '+eggs | +cheese'],
    ['What can I make with eggs and spinach?', '+eggs | +spinach'],
    ['fresh basil, organic eggs, old bay, a nice big steak', '+basil | +eggs | +old bay | +steak'],
    ['frozen peas, smoked ham', '+frozen peas | +smoked ham'],
    ['eggs, that is all, thank you', '+eggs'],
    ['no problem, eggs', '+eggs'],
    ['low on milk, eggs', '+milk | +eggs'],
    ['nothing but eggs', '+eggs'],
    ['um uh okay so', ''],
  ],
  'leftovers': [
    ['leftover chicken and rice', '+chicken* | +rice'],
    ['chicken leftovers, eggs', '+chicken* | +eggs'],
    ['left over rice', '+rice*'],
    ['no leftover chicken', '-chicken'],
  ],
  '"no" for one food': [
    ['eggs no milk spinach cheese', '+eggs | +spinach | +cheese | -milk'],
    ['eggs without milk spinach', '+eggs | +spinach | -milk'],
    ['eggs, not milk, spinach', '+eggs | +spinach | -milk'],
    ['bread, butter, no jam, honey, and no no no milk', '+bread | +butter | +honey | -jam | -milk'],
    ['no um milk', '-milk'],
    ['no more milk, eggs', '+eggs | -milk'],
    ['neither milk nor eggs but cheese', '+cheese | -milk | -eggs'],
    ['none of the milk, eggs', '+eggs | -milk'],
    ['0 eggs, milk', '+milk | -eggs'],
    ['no, milk', '-milk'],
    ['no, we have eggs', '+eggs'],
    ["no we don't have eggs", '-eggs'],
    ['there is no milk there is cheese', '+cheese | -milk'],
  ],
  '"no" for more': [
    ['no milk and spinach', '-milk | -spinach'],
    ['no milk or butter, eggs', '+eggs | -milk | -butter'],
    ['no milk, butter or eggs', '-milk | -butter | -eggs'],
    ["I don't have milk, butter or eggs", '-milk | -butter | -eggs'],
    ["we don't have milk eggs spinach but we have beans", '+beans | -milk | -eggs | -spinach'],
    ["we don't have milk. Or butter. Eggs.", '+eggs | -milk | -butter'],
  ],
  'other ways to say no': [
    ["we have eggs but we don't have milk", '+eggs | -milk'],
    ['we have eggs but we don’t have milk', '+eggs | -milk'],
    ["we don't really have any milk. Eggs.", '+eggs | -milk'],
    ["I don't think we have milk but there's cheese", '+cheese | -milk'],
    ["we haven't got milk. Eggs.", '+eggs | -milk'],
    ["can't find the milk, eggs", '+eggs | -milk'],
    ['we ran out of milk, eggs, spinach', '-milk | -eggs | -spinach'],
    ['we have everything except milk', '-milk'],
    ['everything but milk', '-milk'],
    ['I need milk, but I have eggs', '+eggs | -milk'],
    ['we need to use the milk', '+milk'],
    ['no longer have milk, eggs', '+eggs | -milk'],
    ['dont have milk', '-milk'],
    // "No" and "know" sound the same.
    ['know milk, eggs', '+eggs | -milk'],
  ],
  '"no" after the food': [
    ['the milk is gone, eggs', '+eggs | -milk'],
    ['eggs and milk are gone, we have rice', '+rice | -eggs | -milk'],
    ['rice, eggs and milk are gone', '-eggs | -milk | ?rice'],
    ['the milk is out of date, eggs', '+eggs | -milk'],
    ["eggs, milk we don't have", '+eggs | -milk'],
    ["eggs, milk, we don't have", '+eggs | -milk'],
    ["eggs we don't have, spinach", '-eggs | ?spinach'],
    ["milk, which we don't have, and eggs", '+eggs | -milk'],
    ["milk that we don't have, eggs", '+eggs | -milk'],
    ['milk, gone, eggs', '+eggs | -milk'],
    ["the milk isn't gone, eggs", '+eggs | ?milk'],
    ["eggs and we don't have milk", '+eggs | -milk'],
    ["eggs we don't have and rice", '-eggs | ?rice'],
    // Without a pause it can be about either.
    ["spinach we don't have tomatoes", '-tomatoes | ?spinach'],
    ["we have spinach we don't have tomatoes", '+spinach | -tomatoes'],
    ['milk none, eggs', '+eggs | -milk'],
  ],
  'corrections': [
    ['eggs, no wait, spinach', '+spinach | ?eggs'],
    ['eggs no wait spinach', '+spinach | ?eggs'],
    ['eggs, no hold on, spinach', '+spinach | ?eggs'],
    ['tomatoes, wait no, cherry tomatoes', '+cherry tomatoes | ?tomatoes'],
    ['eggs, I mean egg noodles', '+egg noodles | ?eggs'],
    ["milk, no wait, we don't have milk", '-milk'],
    ['milk, no milk', '-milk'],
    ['eggs, scratch that, no eggs, bacon', '+bacon | -eggs'],
    ['no milk, I mean butter', '-milk | -butter'],
    ['milk, scratch that, milk', '+milk'],
    // A "no" becomes a question, never a "have".
    ['no milk, oh wait, we do have milk', '?milk'],
  ],
  'what cannot be known': [
    ['eggs, no, milk', '?eggs | ?milk'],
    ['do we have milk no', '?milk'],
    ['maybe milk, eggs', '+eggs | ?milk'],
    ["I don't know if we have milk", '?milk'],
    ["we're not out of eggs", '?eggs'],
    ['not much milk, eggs', '+eggs | ?milk'],
    ['almost out of milk', '?milk'],
    ['eggs now milk', '+eggs | ?milk'],
    ['eggs, forget the milk', '+eggs | ?milk'],
  ],
  'words that name no known food': [
    ['that green stuff, eggs', '+eggs | ?that green stuff'],
    ['eggs, zorbs and spinach', '+eggs | +spinach | ?zorbs'],
    ['macadamia milk, eggs', '+eggs | ?macadamia milk'],
    ['no zorb milk, eggs', '+eggs | -zorb milk'],
    ['no zorbs, eggs', '+eggs | -zorbs'],
  ],
  // Which foods are dairy is not known here, so nothing could be taken off the pantry.
  'a "no" to a whole group is shown, not relied on': [
    ['no dairy, eggs', '+eggs | ?no dairy'],
    ["we don't have any meat or eggs", '-eggs | ?no meat'],
    ['meat and vegetables', '+meat | +vegetables'],
  ],
  'a list after "no" without a pause': [
    ['no milk eggs or cheese', '-milk | -eggs | -cheese'],
    ['without milk eggs or butter', '-milk | -eggs | -butter'],
    ['eggs spinach no milk butter or cheese', '+eggs | +spinach | -milk | -butter | -cheese'],
    ['no milk butter eggs or cheese but spinach', '+spinach | -milk | -butter | -eggs | -cheese'],
    ['no milk eggs or cheese we have bread', '+bread | -milk | -eggs | -cheese'],
    ['no milk eggs spinach', '+eggs | +spinach | -milk'],
    ['maybe milk eggs or cheese. Rice.', '+rice | ?milk | ?eggs | ?cheese'],
  ],
  'still to buy': [
    ['I have to buy eggs, milk', '-eggs | -milk'],
    ["we want to buy eggs. Rice.", '+rice | -eggs'],
    ['I forgot to buy tomatoes but I have peppers', '+peppers | -tomatoes'],
    ["we didn't buy milk", '-milk'],
    ["we don't need to buy milk", '?milk'],
    ['we bought milk', '+milk'],
  ],
  'used, eaten or thrown away': [
    ['I used the eggs, rice', '+rice | ?eggs'],
    ['we used all the eggs and milk, rice', '+rice | ?eggs | ?milk'],
    ['the eggs are used up, rice', '-eggs | ?rice'],
    ['we ate all the cheese', '?cheese'],
    ['I threw out the lettuce, rice', '+rice | ?lettuce'],
    ["we can't eat eggs, rice", '+rice | ?eggs'],
    ['we have to eat the salmon today', '+salmon'],
    ['the milk went off, eggs', '+eggs | -milk'],
    ['the milk is sour, sour cream', '+sour cream | -milk'],
    ['the milk is spoilt', '-milk'],
    ['chicken is frozen, rice is cooked', '+chicken | +rice'],
    ['use up the spinach', '+spinach'],
    ["we don't have milk, use up the eggs", '+eggs | -milk'],
  ],
  'a wish, a habit or a question is no "have"': [
    ['I wish we had bacon', '?bacon'],
    ['we never have cilantro', '?cilantro'],
    ['we usually have eggs', '?eggs'],
    ['do we have eggs', '?eggs'],
    ['do we have eggs, milk', '?eggs | ?milk'],
    ['do we have milk no do we have eggs yes', '?milk | ?eggs'],
    ['there was milk', '?milk'],
    ['eggs instead of milk', '+eggs | ?milk'],
    ['eggs yes milk no cheese yes', '+eggs | ?milk | ?cheese'],
    ['eggs 2 milk 0 butter 1', '+eggs | ?milk | ?butter'],
    ['3 eggs 0 milk', '+eggs | -milk'],
  ],
  'an allergy is no "have"': [
    ["I'm allergic to eggs", '?eggs'],
    ["I'm allergic to eggs, milk and nuts. Rice.", '+rice | ?eggs | ?milk | ?nuts'],
    ['my son is allergic to peanuts but we have rice', '+rice | ?son | ?peanuts'],
    ['we have an egg allergy', '?egg'],
    ['we have an egg and a milk allergy. Rice.', '+rice | ?egg | ?milk'],
    ["eggs I'm allergic to", '?eggs'],
    ['eggs make me sick', '?eggs | ?make me sick'],
  ],
  'a food next to a word that is not understood': [
    ['the zorb frobbed the bacon, eggs', '+eggs | ?zorb frobbed | ?bacon'],
    ['zorbing the bacon and rice, eggs', '+eggs | ?zorbing | ?bacon | ?rice'],
    ['eggs and mom frobbed', '+eggs | ?mom frobbed'],
    ['the milk frobbed, eggs', '+eggs | ?milk | ?frobbed'],
    ['I have milk but it frobs, eggs', '+eggs | ?milk | ?frobs'],
    ['my aunt says we have milk', '?aunt says | ?milk'],
    // Another turn or a pause ends it.
    ['zorbs and eggs, zorbs, milk', '+eggs | +milk | ?zorbs'],
    ['eggs, I want to make zorbs', '+eggs | ?make zorbs'],
    ['eggs I want to make zorbs', '+eggs | ?make zorbs'],
  ],
  '"nothing except"': [
    ['nothing except potatoes', '+potatoes'],
    ['there is nothing in the fridge except eggs and cheese', '+eggs | +cheese'],
    ["we don't have anything except eggs", '+eggs'],
    ['everything except eggs', '-eggs'],
  ],
  'an amount after "and" ends the "no"': [
    ['0 eggs and 3 apples', '+apples | -eggs'],
    ['no eggs and two apples', '+apples | -eggs'],
    ['no eggs and 0 apples', '-eggs | -apples'],
    ['no eggs and 2% milk', '-eggs | -milk'],
    ["we don't have eggs and 3 apples", '-eggs | -apples'],
  ],
  'where one turn ends and the next begins': [
    ['it looks like we have eggs, I found some potatoes', '+eggs | +potatoes'],
    ['either chicken or beef', '+chicken | +beef'],
    ["not a single egg, nuts aren't allowed", '-egg | ?nuts'],
    ["we don't have milk but eggs", '+eggs | -milk'],
    ["we don't have milk. Um eggs", '+eggs | -milk'],
    ["we don't have milk, there is rice", '+rice | -milk'],
    ['I know eggs', '+eggs'],
    ['milk, no, wait, eggs', '?milk | ?eggs'],
    ["milk that we don't have and eggs", '-milk | ?eggs'],
  ],
  '"free" is no food': [
    ['egg-free noodles', '+egg free noodles'],
    ['gluten free pasta', '+gluten free pasta'],
    ['egg free', '?egg free'],
  ],
}

describe('splitSpoken', () => {
  for (const [name, rows] of Object.entries(groups)) {
    describe(name, () => it.each(rows)('%s', (said, expected) => expect(read(said)).toBe(expected)))
  }

  it("knows the family's own names, longest first, in their spelling", () => {
    const known = knownOf('BBQ rub', "Grandma's pickle relish", 'zorbs', 'all-purpose flour')
    expect(read("bbq rub, grandma's pickle relish, zorbs, all purpose flour", known)).toBe("+BBQ rub | +Grandma's pickle relish | +zorbs | +all-purpose flour")
    expect(read('bbq rub')).toBe('?bbq rub')
  })

  it('a stored name with a "no" in it does not swallow the "no"', () => {
    expect(read('eggs, no milk', knownOf('no milk', 'no'))).toBe('+eggs | -milk')
  })

  it('a stored name of filler words is no food', () => {
    expect(read('some of the eggs', knownOf('some', 'of the'))).toBe('+eggs')
  })

  it('long speech: everything is read, and the time stays linear', () => {
    const foods = FOODS.filter((f) => !/ and /.test(f))
    const text = foods.slice(0, 150).join(', ')
    expect(splitSpoken(text).have.length).toBeGreaterThan(130)
    // Far more than 30 seconds of speech is cut, not worked through.
    expect(splitSpoken('eggs, '.repeat(50_000)).have).toEqual([{ name: 'eggs' }])
    expect(splitSpoken(`${'um '.repeat(2000)}eggs`).have).toEqual([])
    const story = splitSpoken('and then my neighbour told me about the holiday they had in the mountains last summer with everyone')
    expect(story.have).toEqual([])
    expect(canAddUnclear('my neighbour told me about the holiday')).toBe(false)
    expect([canAddUnclear('no meat'), canAddUnclear('nori rolls')]).toEqual([false, true])
  })

  it('every fixed food is read as itself', () => {
    for (const food of FOODS) expect(read(food), food).toBe(`+${food}`)
  })
})

describe('a food said with a "no" is never in "have"', () => {
  // A small generator with a fixed seed: the same sentences on every machine.
  let seed = 518
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const pick = <T,>(list: readonly T[]): T => list[next(list.length)]
  const foods = ['eggs', 'milk', 'spinach', 'cheddar cheese', 'black beans', 'peanut butter', 'chicken', 'red onions', 'half and half', 'zorbs', 'olive oil', 'tomatoes']
  const yes = ['X', 'some X', 'we have X', 'two cups of X', 'um X', 'also X', 'and X', 'leftover X', 'there is X', 'fresh X']
  const no = [
    'no X', 'no more X', 'not X', 'without X', "we don't have X", "I don't have any X", "we haven't got X", 'we have no X', 'out of X', 'we are out of X', 'ran out of X', 'and no X', 'but no X',
    'there is no X', "there isn't any X", "we don't really have X", 'the X is gone', 'X is gone', "X we don't have", "X, which we don't have", 'no um X', 'no frozen X', 'no leftover X', 'never mind, no X',
    'no wait, no X', 'everything except X', 'missing X', 'we need X', "I don't think we have X", 'know X',
    'I have to buy X', 'forgot to buy X', 'we want to buy X', 'the dog ate the X', 'we threw out the X', 'I used the X', 'used all the X', 'the X went off', 'the X is sour', 'the X is spoilt', 'never have X', 'instead of X',
    'I am allergic to X', 'we frobbed the X', 'the X frobbed', 'no rice, bread or X', 'no rice bread or X', 'do we have X', 'I wish we had X',
  ]
  const between = [', ', '. ', ' ', ' and ', ', and ', ', but ']

  it('in 4,000 made-up sentences', () => {
    for (let n = 0; n < 4000; n++) {
      const left = [...foods]
      const take = () => left.splice(next(left.length), 1)[0]
      let text = ''
      const denied: string[] = []
      for (let k = 2 + next(4); k > 0; k--) {
        const isNo = next(2) === 0
        const food = take()
        if (isNo) denied.push(food)
        text += (text ? pick(between) : '') + pick(isNo ? no : yes).replace('X', food)
      }
      const have = splitSpoken(text).have.map((h) => chosenKey(h.name))
      for (const food of denied) {
        const wrong = have.filter((h) => h === chosenKey(food) || h.endsWith(` ${chosenKey(food)}`))
        expect(wrong, `"${text}" says no ${food}`).toEqual([])
      }
    }
  })
})
