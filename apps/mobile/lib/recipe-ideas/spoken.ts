/**
 * What somebody said they have, split into ingredients without a model (docs/specs/recipe-ideas.md 5.3).
 * Pure: text in, three groups out. The person sees all three and corrects them before anything is looked up.
 *
 * The rule that matters most: **a food that was said with "no" is never in `have`.** Where the words can be
 * read in two ways ("no milk and spinach"), the reading that claims less wins, and where even that is
 * open ("eggs, no, spinach") the food is `unclear`. A wrong "don't have" costs a tap. A wrong "have"
 * sends somebody to the stove without the milk.
 *
 * The same goes for words that are not understood. English has more ways to say "we do not have it" than a list
 * can hold ("the dog ate the bacon"), so a food right behind an unknown word is asked about, not chosen.
 *
 * `dontHave` counts for this one search. It is not a food setting and says nothing about an allergy.
 */
import { MAX_PANTRY_NAME } from '../db/repos/pantry'
import { chosenKey, type KnownNames } from './chosen'
import { FOODS } from './foods'

export interface SpokenItem {
  name: string
  /** "Leftover chicken" is the ingredient "chicken". */
  note?: 'leftover'
}

export interface Spoken {
  have: SpokenItem[]
  dontHave: string[]
  /**
   * Words that name no known food ("that green stuff"), foods whose "yes" or "no" was not clear, and a "no" to a whole
   * group ("no meat"), which begins with "no".
   */
  unclear: string[]
}

/** 30 seconds of fast speech are about 100 words. More than this is not a list of ingredients. */
const MAX_TEXT = 4000
/** The longest food name that is looked for, in words. */
const MAX_WORDS = 6

// --- words ------------------------------------------------------------------------------------------------------

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/).filter(Boolean))
const phrases = (list: string): readonly string[][] =>
  list
    .split(',')
    .map((p) => p.trim().split(/\s+/))
    .sort((a, b) => b.length - a.length)

/** Words that carry nothing, wherever they stand, also inside "do not really have". */
const FILLER = words(`um umm uh uhh uhm er erm hmm hm mm mmm ah oh well okay ok so like basically actually really currently
  still just even yeah yes yep yup hey hi alright anyway please any probably definitely obviously literally honestly quite very
  pretty fresh organic big large small medium huge tiny nice good great new normal regular done thanks finally anymore whatsoever`)
/** The same as phrases. They go before anything else is read, so "no problem" is no "no". */
const FILLER_PHRASES = phrases(`you know, i guess, i think, i believe, let me see, let us see, let me think, let me check, hold on, right now, for now, at the moment,
  in the fridge, in my fridge, in our fridge, in the freezer, in the pantry, in the cupboard, in the house, at home, on hand, running low on, low on, no problem, no worries, no doubt, no thanks, no thank you,
  thank you, that is it, that is all, that is everything, that is about it, and that is it, and that is all, and stuff, and stuff like that, and things like that, and so on, what else,
  what can i make with, what can we make with, what can i cook with, what can we cook with, what can i make, what can we make, make something with, stop listening, done button,
  at all, what do we have, what do i have, what else do we have, what have we got, what is there, give me ideas for, give me ideas with, show me ideas for, show me ideas with,
  show me recipes for, show me recipes with, it looks like, looks like, ideas for, ideas with, recipes for, recipes with, picked up`)
/** The person takes the last thing back. */
const CORRECTIONS = phrases(`no wait, wait no, no sorry, sorry no, oh wait no, no hold on, i mean, i meant, scratch that, strike that, take that back, forget that, never mind, nevermind, make that,
  or rather, correction, sorry`)

/** Words that may stand around a food and are not part of its name. Alone they are no ingredient either. */
const SOFT = words(`i we you he she they it is are was were am be been do did does to in on at of my our the this that these those there here with
  from for left only more enough other another both each all too as well have has got see find own know wait now left over few using use used cook
  want would will can could should some a an lot lots bunch bit little much many couple several half quarter dozen dozens another please maybe also plus then
  what fridge freezer pantry cupboard house home percent by half's which who if whether when because again else about around almost nearly old
  longer think ran run running bought buy seen looking look feel everything something anything plenty ton tons load loads splash
  found either ripe single allowed today tonight yesterday`)
/** Amounts and packs: "two cans of beans", "a head of lettuce". */
const UNITS = words(`bag bags box boxes can cans tin tins jar jars bottle bottles carton cartons pack packs package packages packet packets loaf loaves stick sticks cup cups
  tablespoon tablespoons teaspoon teaspoons tbsp tsp ounce ounces oz pound pounds lb lbs gram grams g kilo kilos kilogram kilograms kg liter liters litre litres
  milliliter milliliters ml quart quarts pint pints gallon gallons slice slices piece pieces clove cloves head heads handful handfuls container containers tub tubs block blocks
  ear ears stalk stalks bunches sprig sprigs pinch dash fillet fillets strip strips bar bars wedge wedges cube cubes half halves quarters pot bowl plate serving servings`)
const NUMBERS = words(`one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty
  sixty seventy eighty ninety hundred thousand zero-point`)
const isAmount = (w: string): boolean => /^[\d./½¼¾⅓⅔%]+$/.test(w) || /^\d+(?:g|kg|ml|l|oz|lb|lbs)$/.test(w) || NUMBERS.has(w)

/** They belong to the food after them: "frozen peas", "smoked ham". */
const DESCRIBES = words(`frozen canned tinned dried smoked ground minced shredded sliced grated diced crushed chopped cooked raw roasted boneless skinless whole red green yellow white
  black brown purple sweet sour spicy unsalted salted plain vanilla greek vegan vegetarian low sodium nonfat fat free skim lean baby wild instant non dairy gluten sugar homemade pickled
  marinated seedless meatless cage range italian mexican thai chinese`)
/** After a food they make another product: "mushroom soup". Said of one thing only, so not after a plural. */
const PRODUCTS = words('broth stock paste sauce powder starch juice extract soup seasoning dressing')
/** An unknown word before one of these names another product: "macadamia milk" is not "milk". */
const KINDS = words('milk butter cream cheese yogurt flour oil sauce broth stock vinegar sugar rice noodles bread powder juice sausage paste syrup')

/** "The milk is gone". */
const GONE = words('gone empty expired spoiled spoilt moldy mouldy rotten rancid stale none')

// --- the known foods --------------------------------------------------------------------------------------------

type Lookup = ReadonlyMap<string, string>
/** A stored name of filler words only is no food. */
const sayable = (name: string): boolean => tokensOf(name).some(({ w }) => !SOFT.has(w) && !FILLER.has(w) && !UNITS.has(w) && !isAmount(w))

let fixed: Map<string, string> | undefined
/** The fixed list by key. Built once, when somebody speaks for the first time. */
function foods(): Lookup {
  if (!fixed) {
    fixed = new Map()
    for (const name of FOODS) fixed.set(chosenKey(name), name)
  }
  return fixed
}

/** Whether it is on the fixed list. */
export const isCommonFood = (name: string): boolean => foods().has(chosenKey(name))

const lastFamily: { known?: KnownNames; names: Lookup } = { names: new Map() }
/** The family's own names. */
function familyNames(known: KnownNames | undefined): Lookup {
  if (!known) return new Map()
  if (lastFamily.known !== known) {
    const names = new Map<string, string>()
    for (const [key, { name }] of known) if (sayable(name)) names.set(key, name)
    lastFamily.known = known
    lastFamily.names = names
  }
  return lastFamily.names
}

const plainText = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()

// --- reading ----------------------------------------------------------------------------------------------------

interface Token {
  w: string
  /** A pause, a comma or the end of a sentence comes before this word. */
  before: '' | ',' | '.'
}

const SHORT: Record<string, string> = { "can't": 'can not', cannot: 'can not', "won't": 'will not', "ain't": 'is not', dont: 'do not', havent: 'have not', isnt: 'is not', arent: 'are not', didnt: 'did not', gotta: 'got to', gonna: 'going to', wanna: 'want to' }
const ENDINGS: ReadonlyArray<[RegExp, string]> = [[/n't$/, ' not'], [/'re$/, ' are'], [/'ve$/, ' have'], [/'m$/, ' am'], [/'ll$/, ' will'], [/'d$/, ' would']]
const IS_SHORT = words('it that there what here he she who everything')

function spelledOut(word: string): string {
  if (Object.prototype.hasOwnProperty.call(SHORT, word)) return SHORT[word]
  for (const [ending, full] of ENDINGS) if (ending.test(word)) return word.replace(ending, full)
  if (word.endsWith("'s") && IS_SHORT.has(word.slice(0, -2))) return `${word.slice(0, -2)} is`
  return word === "let's" ? 'let us' : word
}

function tokensOf(text: string): Token[] {
  const out: Token[] = []
  let before: Token['before'] = ''
  const clean = text.toLowerCase().replace(/[’‘`]/g, "'").replace(/&/g, ' and ').replace(/(\p{L})-(?=\p{L})/gu, '$1 ')
  // A point or a comma between two digits belongs to a number.
  for (const [part] of clean.matchAll(/[\p{L}\p{N}%½¼¾⅓⅔](?:[\p{L}\p{N}%'/½¼¾⅓⅔]|[.,](?=\d))*|[,;:.!?\n…]|\s[-–—]\s/gu)) {
    if (/^[\s,;:.!?\n…–—-]+$/.test(part)) {
      const pause = /[.!?…]/.test(part) ? '.' : ','
      if (before !== '.') before = pause
      continue
    }
    for (const w of spelledOut(part.replace(/'+$/, '')).split(' ')) {
      out.push({ w, before })
      before = ''
    }
  }
  return out
}

/** The first of `list` that starts at `i`, all of it without a pause. */
function phraseAt(tokens: readonly Token[], i: number, list: readonly string[][]): number {
  for (const phrase of list) {
    if (phrase.every((w, k) => tokens[i + k]?.w === w && (k === 0 || tokens[i + k].before === ''))) return phrase.length
  }
  return 0
}

/** Without the words that say nothing. The pause before one of them stays. */
function withoutFiller(tokens: readonly Token[]): Token[] {
  const out: Token[] = []
  let pause: Token['before'] = ''
  const keep = (t: Token) => {
    out.push({ ...t, before: t.before === '.' || pause === '.' ? '.' : t.before || pause })
    pause = ''
  }
  for (let i = 0; i < tokens.length; ) {
    const long = phraseAt(tokens, i, CORRECTIONS)
    const drop = phraseAt(tokens, i, FILLER_PHRASES) || (FILLER.has(tokens[i].w) ? 1 : 0)
    if (drop > 0) {
      if (tokens[i].before === '.' || pause === '') pause = tokens[i].before
      i += drop
      continue
    }
    for (const n = i + Math.max(1, long); i < n; i++) keep(tokens[i])
  }
  return out
}

/** "know milk" is how recognition can write "no milk". "I know" and "do not know" are taken apart below. */
const NEGATORS = words('no not nope nah without nor neither minus zero 0 know')

const LACKING = phrases('buy, have to buy, have to get, got to buy, got to get, want to buy, want to get, going to buy, going to get, forgot to buy, forgot to get, out of, except for, except, apart from, other than, all but, everything but, anything but, need to buy, need to get, need, needs, missing, lacking, lack, used up, finished')
/** They say yes although one of their words could say no. */
const TO_USE = phrases('nothing but, use up, using up, have to eat, need to eat, needs to be eaten, need to be eaten, need to use up, need to use, needs to be used, needs using, have to use, want to use, want to use up')
const DOUBTS = phrases(`running out of, almost out of, nearly out of, short on, short of, forget, skip, not sure, no idea, maybe, perhaps, possibly, might have, may have, might, if, whether, had,
  there was, there were, used, used the last, used all, eat, eats, ate, eaten, drank, never, nobody, forgot, threw out, threw away, thrown out, thrown away, throw out, throw away, toss, tossed, hold the,
  leave out, avoid, hate, instead of, could use, wish, usually, normally, sometimes, do we have, do i have, do you have, did we, is there, are there`)
/** "I am allergic to eggs" says nothing about the fridge, and must never put the eggs on the list. It is not stored either: that is what the food settings are for. */
const ALLERGY = /^(?:allerg|intoleran)/
/** "Except" and its kind. After "nothing" they name what there is. */
const EXCEPT = words('except apart other')
/** Said of a food before it, with a word that is not understood: "the milk turned". */
const IS_SAID = words('is are was were went goes smells smell tastes taste looks look makes make gives give became fell broke')
const POINTS_BACK = words('it they them both')
const SUBJECTS = words('i we you he she')
/**
 * Whole groups. "No meat" would have to take the chicken off the pantry, and which foods are meat is not known here. So a
 * "no" to one of these is shown as not understood, and nobody relies on it.
 */
const GROUPS = new Set(
  ['dairy', 'meat', 'fish', 'seafood', 'shellfish', 'poultry', 'vegetables', 'veggies', 'greens', 'fruit', 'produce', 'protein', 'nuts', 'berries', 'herbs', 'spices', 'grains', 'carbs', 'gluten', 'food', 'groceries', 'snacks', 'drinks', 'condiments'].map(chosenKey),
)
const RAN_OUT = phrases('out of date, is out, are out, ran out, run out, went bad, gone bad, is bad, are bad, went off, gone off, is off, are off, went sour, gone sour, turned sour, is sour, are sour, went stale, is finished, are finished, all finished')

type Group = 'have' | 'dont' | 'unclear'

interface Mention {
  key: string
  name: string
  group: Group
  note?: 'leftover'
  /** Said in the clause with this number. A pause starts a new one. */
  clause: number
  /** Right after "we have". */
  sure?: boolean
}

/** How the words before a food make it a "no" or a "perhaps". Null is a plain "have". */
interface Mood {
  group: 'dont' | 'unclear'
  /** "We don't have milk, butter": goes on over commas. "No milk, butter" is the milk only. */
  list: boolean
  /** A food has followed already. */
  used: boolean
  /** It began with a bare "no", which can also be an answer: "no, we have eggs". */
  bareNo: boolean
}
/** For a food right behind words that were not understood. */
const PUZZLED: Mood = { group: 'unclear', list: false, used: false, bareNo: false }

export function splitSpoken(text: string, known?: KnownNames): Spoken {
  const all = tokensOf(text.slice(0, MAX_TEXT))
  const tokens = withoutFiller(all)
  /** Somebody goes through a list and answers it: "eggs yes, milk no". */
  const answers = all.some(({ w, before }, i) => i > 0 && before === '' && (w === 'yes' || w === 'yep'))
  const own = familyNames(known)
  const list = foods()

  const mentions: Mention[] = []
  let clause = 0
  let mood = null as Mood | null
  /** "No milk and butter": the next food after "and" belongs to the "no" too. */
  let linked = false
  let leftover = false
  let pronoun = false
  /** "We have" came just before. */
  let affirmed = false
  /** An "and" or a "but" came after the last food. */
  let joined = false
  let describing: string[] = []
  let unknown: string[] = []

  const add = (name: string, group: Group, note?: 'leftover') => {
    const key = chosenKey(name)
    if (key !== '') mentions.push({ key, name, group, clause, sure: affirmed, ...(note ? { note } : {}) })
    affirmed = false
    joined = false
  }
  const last = (): Mention | undefined => mentions[mentions.length - 1]

  /**
   * Words that were not understood become one entry, and the answer is true. Words that only stand around a food are
   * dropped. "The milk turned": what was said of a food before is not understood either, so the food is asked about.
   */
  const flushUnknown = (): boolean => {
    const run = unknown
    unknown = []
    if (run.every((w) => SOFT.has(w) || UNITS.has(w) || isAmount(w))) return false
    // "The chicken is frozen" is chicken.
    if (last()?.clause === clause && ['is', 'are'].includes(run[0]) && run.every((w) => SOFT.has(w) || DESCRIBES.has(w))) return false
    const back = run.some((w) => POINTS_BACK.has(w))
    const verb = run.findIndex((w) => IS_SAID.has(w) || /..ed$/.test(w))
    // "Eggs, I want to make pancakes" says nothing of the eggs.
    const ofFood = verb >= 0 && !joined && !run.slice(0, verb).some((w) => SUBJECTS.has(w))
    if (back || ofFood) {
      const here = mentions.filter((m) => m.clause === clause)
      for (const m of here.length > 0 || !back ? here : mentions.slice(-1)) if (m.group === 'have') m.group = 'unclear'
    }
    const noise = (w: string) => SOFT.has(w) && !['that', 'this', 'those', 'these'].includes(w)
    let [from, to] = [0, run.length]
    while (noise(run[from]) || UNITS.has(run[from]) || isAmount(run[from])) from++
    while (SOFT.has(run[to - 1])) to--
    const said = run.slice(from, to).join(' ')
    add(said, mood && !mood.used ? mood.group : 'unclear')
    return true
  }

  /** The end of a clause while a "no" still waits for its food. */
  const dangling = (atEnd: boolean) => {
    if (!mood || mood.used) return
    const before = last()
    const same = before?.clause === clause
    if (mood.list && before && (same || atEnd)) {
      // "Eggs we don't have, spinach".
      before.group = mood.group
      if (same) mood = { group: 'unclear', list: false, used: false, bareNo: false }
    } else if (before) {
      // "Eggs, no, spinach" can take back the eggs or say no to the spinach.
      before.group = 'unclear'
      if (!mood.list) mood = { ...mood, group: 'unclear' }
    }
  }

  const pause = (kind: ',' | '.', i: number) => {
    unknown.push(...describing)
    describing = []
    const spoke = mood !== null && !mood.used && unknown.some((w) => !SOFT.has(w) && !UNITS.has(w) && !isAmount(w))
    flushUnknown()
    if (spoke) mood!.used = true
    dangling(false)
    const goesOn = tokens[i].w === 'or' || tokens[i].w === 'nor'
    if (mood?.used && !goesOn && (kind === '.' || (!mood.list && !orFollows(tokens, i)))) mood = null
    // "No milk, butter or eggs" is a list.
    else if (mood?.used) mood = { ...mood, list: true }
    clause++
    linked = false
    pronoun = false
  }

  const negate = (group: Mood['group'], isList: boolean, bareNo = false) => {
    // "Not out of milk" is not a "no", and nobody has to work out what it is.
    const doubled = mood !== null && !mood.used && (mood.group === 'unclear' || (isList && group === 'dont' && !mood.bareNo))
    mood = { group: doubled ? 'unclear' : group, list: isList, used: false, bareNo }
    linked = false
    affirmed = false
  }

  /** "Milk that we don't have", "milk, which we are out of". */
  const saidOf = (about: Mention, i: number): boolean =>
    saidSince(tokens, i, 'which') ? about.clause >= clause - 1 : about.clause === clause && saidSince(tokens, i, 'that')
  /** "Eggs we don't have milk", without a pause: the "no" may be about the eggs. */
  const questionLast = (i: number) => {
    const about = last()
    const open = about?.clause === clause && about.group === 'have' && !about.sure && !joined
    if (about && open && ['we', 'i', 'you', 'they'].some((who) => saidSince(tokens, i, who))) about.group = 'unclear'
  }
  /** The food before is the one there is none of. One that follows with "and" and no pause may be too. */
  const deny = (about: Mention): Mood => {
    about.group = 'dont'
    return { group: 'unclear', list: false, used: true, bareNo: false }
  }

  /** "The eggs and the milk are gone": what was said in this clause. Before it, nobody can tell. */
  const gone = (many: boolean) => {
    const denied = mood !== null && !mood.used
    const here = mentions.filter((m) => m.clause === clause)
    const hit = here.length > 0 ? here : mentions.slice(-1)
    for (const m of hit) m.group = denied ? 'unclear' : 'dont'
    if (many && here.length > 0) for (const m of mentions) if (m.clause < clause && m.group === 'have') m.group = 'unclear'
    if (denied) mood = null
  }

  const food = (name: string, at: number, puzzled: boolean) => {
    if (mood && mood.used && !mood.list && !linked) {
      // "No milk eggs or cheese" and "maybe milk eggs or cheese" are lists too, with no pause in them.
      mood = orFollows(tokens, at) ? { ...mood, list: true } : null
    }
    if (puzzled && !mood) mood = { ...PUZZLED }
    add(name, mood ? mood.group : 'have', leftover ? 'leftover' : undefined)
    if (mood) mood.used = true
    linked = false
    leftover = false
  }

  for (let i = 0; i < tokens.length; ) {
    const { w, before } = tokens[i]
    if (before !== '' && i > 0) pause(before, i)

    const corrected = phraseAt(tokens, i, CORRECTIONS)
    if (corrected > 0) {
      flushUnknown()
      const taken = last()
      if (taken) {
        // "No milk, I mean butter": the butter is what there is none of.
        mood = taken.group === 'dont' ? { group: 'dont', list: false, used: false, bareNo: false } : null
        if (taken.group === 'have') taken.group = 'unclear'
      }
      i += corrected
      // A pause after "no wait" belongs to it.
      if (i < tokens.length) tokens[i] = { ...tokens[i], before: '' }
      clause++
      continue
    }

    const match = longestFood(tokens, i, own, list)
    // "Three cloves of garlic", "a can of beans": a pack, not the spice.
    const pack = UNITS.has(w) && tokens[i + 1]?.w === 'of' && tokens[i + 1].before === ''
    if (match && !pack) {
      let name = match.name
      let next = i + match.length
      const after = tokens[next]
      if (after && after.before === '' && after.w === 'free') {
        // "Egg free noodles" has no egg in it.
        describing.push(name, 'free')
        i = next + 1
        continue
      }
      const alone = match.length === 1 && KINDS.has(w)
      if (alone && unknown.length > 0 && !SOFT.has(unknown[unknown.length - 1]) && !UNITS.has(unknown[unknown.length - 1]) && !isAmount(unknown[unknown.length - 1])) {
        // "Macadamia milk", when nobody here knows it, is not milk.
        unknown.push(...describing, w)
        describing = []
        const waits = mood !== null && !mood.used
        flushUnknown()
        if (waits && mood) mood.used = true
        i = next
        continue
      }
      const puzzled = flushUnknown()
      if (after && after.before === '' && PRODUCTS.has(after.w) && chosenKey(name) === plainText(name)) {
        name = `${name} ${after.w}`
        next++
      }
      food([...describing, name].join(' '), i, puzzled)
      describing = []
      i = next
      continue
    }

    if (describing.length > 0 && !DESCRIBES.has(w)) {
      unknown.push(...describing)
      describing = []
    }

    const toUse = phraseAt(tokens, i, TO_USE)
    if (toUse > 0) {
      flushUnknown()
      mood = null
      i += toUse
      continue
    }
    if (ALLERGY.test(w)) {
      // Also "an egg allergy" and "eggs I am allergic to".
      flushUnknown()
      for (const m of mentions) if (m.clause === clause && m.group === 'have') m.group = 'unclear'
      // With its food said already ("a milk allergy"), it does not wait for one in the next sentence.
      mood = { ...PUZZLED, list: true, used: last()?.clause === clause }
      linked = false
      affirmed = false
      i++
      continue
    }
    const lacking = phraseAt(tokens, i, LACKING)
    const doubt = phraseAt(tokens, i, DOUBTS)
    // The longer one: "used up" is not "used".
    if (doubt > 0 && doubt > lacking) {
      flushUnknown()
      // A question, "not sure", "if" and "out of" go on over commas.
      negate('unclear', ['do', 'did', 'is', 'are'].includes(w) || ['sure', 'idea', 'if', 'whether', 'of'].includes(tokens[i + doubt - 1].w))
      i += doubt
      continue
    }
    const ranOut = phraseAt(tokens, i, RAN_OUT)
    const outOf = ranOut > 0 && tokens[i + ranOut - 1].w === 'out' && tokens[i + ranOut]?.w === 'of'
    if (ranOut > 0 && !outOf && mentions.length > 0) {
      flushUnknown()
      gone(w === 'are')
      i += ranOut
      continue
    }
    if (w === 'none' && tokens[i + 1]?.w === 'of') {
      flushUnknown()
      negate('dont', false)
      i += 2
      continue
    }
    if (GONE.has(w) && mentions.length > 0) {
      flushUnknown()
      gone(tokens[i - 1]?.w === 'are' || tokens[i - 2]?.w === 'are')
      i++
      continue
    }
    if (lacking > 0 && EXCEPT.has(w) && (unknown.includes('nothing') || (mood && !mood.used && unknown.includes('anything')))) {
      // "Nothing except potatoes", "we do not have anything except potatoes": there are potatoes.
      unknown = []
      mood = null
      affirmed = true
      i += lacking
      continue
    }
    if (lacking > 0) {
      flushUnknown()
      const about = last()
      if (about && saidOf(about, i)) mood = deny(about)
      // "We did not buy milk" is no double "no".
      else if (w === 'buy' && mood !== null && !mood.used) mood = { ...mood, list: true }
      else {
        questionLast(i)
        negate('dont', true)
      }
      i += lacking
      continue
    }
    if (NEGATORS.has(w) && !(w === 'know' && ['i', 'you', 'we', 'not', 'to', 'they'].includes(tokens[i - 1]?.w))) {
      flushUnknown()
      const about = last()
      const bare = w === 'no' || w === 'nope' || w === 'nah'
      const zero = w === '0' || w === 'zero'
      if (about && saidOf(about, i)) mood = deny(about)
      else if (about?.clause === clause && !joined && before === '' && ((bare && answers) || (zero && !countsFirst(tokens, i)))) {
        // "Eggs yes milk no cheese yes", "eggs 2 milk 0 butter 1": it can belong to the food on either side.
        if (about.group === 'have') about.group = 'unclear'
        mood = { ...PUZZLED }
      }
      // "No, we do not have eggs" is one "no" said twice.
      else if (mood !== null && !mood.used && mood.group === 'dont') mood = { ...mood, bareNo: mood.bareNo && bare }
      else {
        if ([1, 2].some((k) => ['have', 'got'].includes(tokens[i + k]?.w))) questionLast(i)
        negate('dont', false, bare)
      }
      i++
      // The "have" of "that we don't have" is no new "we have".
      if (mood?.used) while (tokens[i]?.before === '' && (tokens[i].w === 'have' || tokens[i].w === 'got')) i++
      pronoun = false
      continue
    }
    if (mood && !mood.used && (w === 'sure' || w === 'certain' || w === 'know' || w === 'remember')) {
      // "I don't know if we have milk".
      mood = { ...mood, group: 'unclear', list: true }
      i++
      continue
    }
    if (mood && !mood.used && !mood.bareNo && (w === 'much' || w === 'many' || w === 'enough' || w === 'only')) {
      mood = { ...mood, group: 'unclear' }
      i++
      continue
    }
    if (w === 'now' && tokens[i + 1]?.before === '' && longestFood(tokens, i + 1, own, list)) {
      // "Eggs now milk" may well have been "no milk".
      flushUnknown()
      negate('unclear', false)
      i++
      continue
    }
    if (w === 'but' || w === 'however' || w === 'although') {
      flushUnknown()
      dangling(false)
      mood = null
      joined = true
      i++
      continue
    }
    const there = w === 'there' && ['is', 'are'].includes(tokens[i + 1]?.w)
    if (w === 'have' || w === 'has' || w === 'got' || there) {
      if (mood && !mood.used && !(mood.bareNo && (pronoun || there))) {
        // "Do not have", "have not got".
        if (!mood.bareNo) mood = { ...mood, list: true }
      } else if (!mood || mood.used || mood.group === 'dont') {
        // "I doubt we have eggs", "we usually have eggs".
        const puzzled = flushUnknown()
        mood = puzzled ? { ...PUZZLED } : null
        affirmed = !puzzled
      }
      i += there ? 2 : 1
      continue
    }
    if (w === 'and' || w === 'or' || w === 'plus' || w === 'also' || w === 'then' || w === 'with') {
      flushUnknown()
      // "Eggs we don't have and rice".
      dangling(false)
      joined = true
      // "0 eggs and 3 apples": the apples are counted.
      const counted = tokens[i + 1] !== undefined && isAmount(tokens[i + 1].w) && !/^0|%$/.test(tokens[i + 1].w)
      linked = mood !== null && mood.used && !(w === 'and' && counted)
      i++
      continue
    }
    if (w === 'leftover' || w === 'leftovers' || (w === 'left' && tokens[i + 1]?.w === 'over')) {
      const about = last()
      // "Chicken leftovers" was said of the chicken.
      if (w !== 'leftover' && about?.clause === clause && unknown.length === 0 && !linked && tokens[i - 1]?.w !== 'and') about.note = 'leftover'
      else leftover = true
      i += w === 'left' ? 2 : 1
      continue
    }
    if (DESCRIBES.has(w)) {
      describing.push(w)
      i++
      continue
    }
    if (['i', 'we', 'you', 'they'].includes(w)) pronoun = true
    unknown.push(w)
    i++
  }
  unknown.push(...describing)
  const spoke = unknown.some((w) => !SOFT.has(w) && !UNITS.has(w) && !isAmount(w))
  flushUnknown()
  if (!spoke) dangling(true)

  return grouped(mentions)
}

/** The longest known name that starts at `at`, without a pause or a "no" in it. */
function longestFood(all: readonly Token[], at: number, family: Lookup, common: Lookup): { name: string; length: number } | null {
  let said = ''
  let best: { name: string; length: number } | null = null
  for (let n = 1; n <= MAX_WORDS && at + n <= all.length; n++) {
    const t = all[at + n - 1]
    if (n > 1 && t.before !== '') break
    // A stored name with a "no" in it ("no salt butter") must not swallow the "no" that somebody says.
    if (NEGATORS.has(t.w)) break
    said = n === 1 ? t.w : `${said} ${t.w}`
    const key = chosenKey(said)
    const name = family.get(key) ?? common.get(key)
    // The family's own spelling where only capitals and hyphens differ, else the words that were said.
    if (name !== undefined) best = { name: plainText(name) === plainText(said) ? name : said, length: n }
  }
  return best
}

/** Whether `word` stands between the last pause and `i`, with nothing but soft words after it. */
function saidSince(tokens: readonly Token[], i: number, word: string): boolean {
  for (let k = i - 1; k >= 0; k--) {
    if (tokens[k].w === word) return true
    if (tokens[k + 1].before !== '' || !SOFT.has(tokens[k].w)) return false
  }
  return false
}

/** Whether the clause that `i` is in began with an amount: "3 eggs 0 milk", not "eggs 3 milk 0". */
function countsFirst(tokens: readonly Token[], i: number): boolean {
  let start = i
  while (start > 0 && tokens[start].before === '') start--
  return isAmount(tokens[start].w)
}

/** Whether an "or" comes before the sentence ends or takes another turn: "no milk, butter or eggs". */
function orFollows(tokens: readonly Token[], from: number): boolean {
  for (let k = from; k < tokens.length; k++) {
    if (k > from && tokens[k].before === '.') return false
    const { w } = tokens[k]
    if (w === 'or' || w === 'nor') return true
    if (w === 'but' || w === 'have' || w === 'got' || NEGATORS.has(w)) return false
  }
  return false
}

const NO = 'no'

/** Each ingredient once, in the order it was first said. */
function grouped(mentions: readonly Mention[]): Spoken {
  const byKey = new Map<string, Mention[]>()
  for (const m of mentions) byKey.set(m.key, [...(byKey.get(m.key) ?? []), m])
  const out: Spoken = { have: [], dontHave: [], unclear: [] }
  for (const said of byKey.values()) {
    const { name } = said[0]
    const final = said[said.length - 1].group
    const denied = said.some((m) => m.group === 'dont')
    // "No milk, wait, we have milk": a "no" is never turned into a "have", only into a question.
    if (denied && GROUPS.has(said[0].key)) out.unclear.push(`${NO} ${name}`)
    else if (denied) (final === 'dont' ? out.dontHave : out.unclear).push(name)
    else if (final === 'have') out.have.push(said.some((m) => m.note) ? { name, note: 'leftover' } : { name })
    else out.unclear.push(name)
  }
  return out
}

/** Whether "Add anyway" can take it: a long sentence is no ingredient, and "no meat" is none at all. */
export const canAddUnclear = (name: string): boolean => !name.startsWith(`${NO} `) && name.length <= MAX_PANTRY_NAME && name.split(' ').length <= MAX_WORDS
