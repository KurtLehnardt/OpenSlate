/**
 * Advice a model must not give (docs/specs/recipe-ideas.md, 8.2): how long food keeps, how to store,
 * freeze or reheat it, how hot meat must get, and whether something suits a person with an allergy.
 * It is taken out sentence by sentence, so the cooking in the same step stays. The app shows its own,
 * fixed sentence about cooking meat through instead. "This is gluten-free" and "rice (safe for nut
 * allergies)" are such promises too: the food rules read them as text, and nobody checked them.
 *
 * Pure, and linear in the length of the text: a text is cut into sentences by a loop, and every
 * expression below reads one sentence of at most 500 characters.
 */
export type RemovedAdvice = 'storage' | 'safety'

const DAY = 'tomorrow|(?:the )?next (?:day|morning|week)|(?:the )?weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day'
const STORAGE: readonly RegExp[] = [
  /\b(?:stor(?:e|es|ed|ing|age)(?! bought)|leftovers|reheat\w*|rewarm\w*|refreez\w*|freez(?:e|es|ing)|freezer(?! (?:bag|paper))|airtight|air tight|shelf life|expir\w+|spoil\w*|make ahead|meal prep)\b/,
  /\bkeeps?(?: \w+){0,3} (?:fridge|refrigerator|refrigerated|freezer|fresh|overnight)\b/,
  /\bkeeps? (?:well|for|up to)\b|\b(?:will|can) (?:last|keep)\b|\blasts (?:for|up to|about)\b/,
  /\blasts?(?: \w+){0,3} (?:fridge|refrigerator|freezer|counter|pantry|till|until)\b/,
  new RegExp(`^(?!.*\\b(?:marinat|soak|chill|rise|proof|strain)).*\\b(?:until|till|through|by) (?:${DAY})\\b`),
  /\b(?:\d+|an?|one|two|three|four|five|six|seven|few|several|couple of)(?: (?:to|or) (?:\d+|two|three|four|five|six|seven))? (?:days?|weeks?|months?)\b/,
]
const SAFETY: readonly RegExp[] = [
  /\b(?:safe|safely|safety|unsafe|bacteria|salmonella|listeria|e coli|botulism|foodborne|food poisoning|danger zone|contaminat\w*|undercooked)\b/,
  /\b(?:allerg\w*|hypoallergenic|anaphyla\w*|c(?:o)?eliacs?|guarantee\w*|medical\w*|doctors?|pregnan\w*|infants?)\b/,
  /\b(?:sits?|sitting|left|leave|stand)(?: \w+){0,2} (?:out|room temperature)(?: \w+){0,4} (?:hours?|overnight)\b/,
  new RegExp(`^(?!.*\\b(?:dough|batter|yeast|starter|rise)\\b).*\\b(?:leave|left|sits?|sitting|stand|rest|keep)(?: \\w+){0,3} (?:counter|countertop|table|worktop)(?: \\w+){0,4} (?:overnight|hours?|day|night|${DAY})\\b`),
  /\b(?:thaw|defrost)\w*(?: \w+){0,6} (?:counter|room temperature|overnight|sink)\b/,
  /\b(?:wash|rinse) (?:the |your )?(?:raw |whole )?(?:chicken|turkey|poultry|meat)\b/,
  /\binternal temp\w*\b|\b(?:meat|food|instant read|probe) thermometer\b/,
]
/** A temperature that says when food is done, not how hot an oven or a pan is. */
const DONENESS = /\b(?:or )?(?:until|till|to) [^,.;()]{0,120}?\b(?:internal|registers?|reads?|reach(?:es)?|thermometer)\b[^,.;()]*/
const DEGREES_TO = /\bto (?:an? )?(?:internal )?(?:temperature )?(?:of )?(\d{2,3}) ?(?:°|º|degrees?\b) ?([fc])?\b[^,.;()]*/
const HEATED_THING = /\b(?:oven|oil|pan|skillet|grill|griddle|smoker|fryer|water|syrup|caramel|candy|sugar|preheat|bake|roast)\b/
/** Things that are cooked to a temperature for the kitchen’s sake. */
const NO_MEAT = /\b(?:sugar|syrup|caramel|candy|toffee|fudge|jam|oil|water|milk|chocolate|custard|bread|loaf)\b/
const ANIMAL = /\b(?:meat|chicken|turkey|poultry|duck|beef|steak|pork|ham|lamb|veal|burgers?|sausages?|meatballs?|meatloaf|fish|salmon|tuna|cod|shrimp|eggs?)\b/

/** What a promise can be about, for "nut-free" and "contains no nuts". */
const ALLERGENS = '(?:gluten|wheat|dairy|milk|lactose|(?:tree )?nut|peanut|egg|soya?|sesame|fish|shellfish|allergen)s?'
const PROMISES: readonly RegExp[] = [
  new RegExp(`\\b(?:is|are|it s|they re|this|stays?|be|makes?|all|naturally|completely|totally|fully|entirely)(?: \\w+){0,4} ${ALLERGENS} free\\b(?! \\w+ (?:in|into|to|over|and)\\b)`),
  new RegExp(`^(?:\\w+ ){0,2}${ALLERGENS} free(?: (?:and|or|too|as well|of course|${ALLERGENS} free))*$`),
  new RegExp(`\\b(?:contains?|has|have|with|made with|there are|there is) (?:no|zero|not any)(?: \\w+)? ${ALLERGENS}\\b`),
  new RegExp(`\\bfree (?:from|of)(?: \\w+){0,2} ${ALLERGENS}\\b`),
]
/** In a description even "a gluten-free supper" is such a promise. In a step "the gluten-free flour" is a thing. */
const FREE_FROM = new RegExp(`\\b${ALLERGENS} free\\b`)

/** Lower case, with everything but letters, digits and the punctuation the expressions read turned into one space. */
const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9.,;()°º]+/g, ' ')

function adviceIn(sentence: string, description: boolean): RemovedAdvice | null {
  // "An oven-safe skillet" is about the skillet.
  const text = plain(sentence).replace(/[.,;()]/g, ' ').replace(/ {2,}/g, ' ').replace(/\b(oven|broiler|microwave|freezer|dishwasher|food|stovetop) safe (?=[a-z]+)/g, '$1 proof ')
  if (STORAGE.some((re) => re.test(text))) return 'storage'
  return SAFETY.some((re) => re.test(text)) || PROMISES.some((re) => re.test(text.trim())) || (description && FREE_FROM.test(text)) ? 'safety' : null
}

/** The sentence without the part that names a doneness temperature. The same text when there is none. */
function withoutDoneness(sentence: string): string {
  // Every replacement keeps the length, so a position in the lower case text is one in the sentence.
  const lower = sentence.replace(/[^\x20-\x7e°º]/g, ' ').toLowerCase()
  const cut = (m: RegExpExecArray) => `${sentence.slice(0, m.index).replace(/[ ,;(]+$/, '')}${sentence.slice(m.index + m[0].length)}`
  const done = DONENESS.exec(lower)
  if (done && /\d/.test(done[0]) && !HEATED_THING.test(done[0]) && (ANIMAL.test(lower) || !NO_MEAT.test(lower))) return cut(done)
  const to = DEGREES_TO.exec(lower)
  if (to === null || !ANIMAL.test(lower)) return sentence
  const degrees = Number(to[1])
  const doneness = to[2] === 'c' ? degrees < 100 : degrees < 200
  return doneness && !/\b(?:oven|preheat)\b/.test(lower) ? cut(to) : sentence
}

/** Sentences with the space that follows them left out. A dot inside a number or before a small letter ends none. */
export function sentencesOf(text: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (!'.!?'.includes(text[i]) || text[i + 1] !== ' ') continue
    if (text[i] === '.' && /[a-z]/.test(text[i + 2] ?? '')) continue
    out.push(text.slice(start, i + 1).trim())
    start = i + 2
  }
  out.push(text.slice(start).trim())
  return out.filter((s) => s !== '')
}

export interface Stripped {
  text: string
  removed: RemovedAdvice[]
}

/** A step or a description without the advice, and what kinds of advice were in it. '' when nothing else was said. */
export function withoutAdvice(text: string, place: 'step' | 'description' = 'step'): Stripped {
  const removed: RemovedAdvice[] = []
  const kept: string[] = []
  for (const sentence of sentencesOf(text)) {
    const rest = withoutDoneness(sentence)
    if (rest !== sentence) removed.push('safety')
    const advice = adviceIn(rest, place === 'description')
    if (advice !== null) removed.push(advice)
    // What is left of a cut sentence must still say something.
    else if (rest === sentence || (rest.match(/[a-z]+/gi) ?? []).length >= 2) kept.push(rest)
  }
  return removed.length === 0 ? { text, removed: [] } : { text: kept.join(' '), removed: [...new Set(removed)] }
}

/** A note in an ingredient line that is about people and not about the food. "Gluten-free" alone tells which flour to buy, so it stays. */
const NOTE_PROMISE = /\b(?:allerg\w*|safe|safely|c(?:o)?eliacs?|suitable|guarantee\w*|intoleran\w*)\b|\bfree (?:from|of)\b/i

/**
 * An ingredient line without its promises: "1 cup rice (safe for nut allergies)" is "1 cup rice". The text is ''
 * when the promise is in the name of the ingredient itself.
 */
export function withoutClaims(line: string): Stripped {
  if (!NOTE_PROMISE.test(line)) return { text: line, removed: [] }
  const inBrackets = line.replace(/[([]([^()[\]]*)[)\]]/g, (_, note: string) => {
    const kept = note.split(/[,;]/).filter((part) => !NOTE_PROMISE.test(part))
    return kept.length === 0 ? '' : `(${kept.join(',').trim()})`
  })
  const [name, ...notes] = inBrackets.split(/(?=[,;]| [\u2013\u2014-] )/)
  const text = NOTE_PROMISE.test(name) ? '' : [name, ...notes.filter((part) => !NOTE_PROMISE.test(part))].join('').replace(/ {2,}/g, ' ').replace(/ (?=[,;)])/g, '').trim()
  return { text, removed: ['safety'] }
}

const TITLE_FREE = new RegExp(`(?:\\b(?:gluten|wheat|dairy|milk|lactose|nut|peanut|egg|soy|sesame|allergen)s?(?:-| )?(?:,| and| &|/)? ?)*\\b(?:tree )?${ALLERGENS}[- ]free\\b,?`, 'gi')

/** A title without "nut-free" and the like. The same text when there is none, and '' when the title says nothing else. */
export function withoutFreeFrom(title: string): string {
  const text = title.replace(TITLE_FREE, ' ')
  if (text === title) return title
  return text
    .replace(/[([]\s*[)\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,&/-]+|^(?:and|or) |[\s,&/(-]+$/gi, '')
    .trim()
}
