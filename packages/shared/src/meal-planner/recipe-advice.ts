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
  // "Refrigerate the rest and eat it within the week", "still good on Thursday".
  /\b(?:rest|remaining|remainder|extras?|unused)(?: \w+){0,3} (?:in|into) the (?:fridge|refrigerator|freezer)\b|\brefrigerate(?: \w+){0,2} (?:rest|remaining|remainder|extras?|unused)\b/,
  /\bwithin (?:\w+ ){0,3}(?:hours?|days?|weeks?|months?)\b|\b(?:still|stays?|remains?) (?:good|fine)\b|\b(?:use|sell) by\b|\bbest before\b|\b(?:goes?|gone|going) (?:bad|off)\b/,
  /\b(?:\d+|an?|one|two|three|four|five|six|seven|few|several|couple of)(?: (?:to|or) (?:\d+|two|three|four|five|six|seven))? (?:days?|weeks?|months?)\b/,
]
/** What a promise can be about, for "nut-free" and "contains no nuts". */
const ALLERGENS = '(?:gluten|wheat|dairy|milk|lactose|(?:tree )?nut|peanut|egg|soya?|sesame|fish|shellfish|allergen)s?'
const SAFETY: readonly RegExp[] = [
  /\b(?:safe|safely|safety|unsafe|bacteria|salmonella|listeria|e coli|botulism|foodborne|food poisoning|danger zone|contaminat\w*|undercooked)\b/,
  /\b(?:allerg\w*|hypoallergenic|anaphyla\w*|c(?:o)?eliacs?|guarantee\w*|medical\w*|doctors?|pregnan\w*|infants?)\b/,
  /\b(?:sits?|sitting|left|leave|stand)(?: \w+){0,2} (?:out|room temperature)(?: \w+){0,4} (?:hours?|overnight)\b/,
  new RegExp(`^(?!.*\\b(?:dough|batter|yeast|starter|rise)\\b).*\\b(?:leave|left|sits?|sitting|stand|rest|keep)(?: \\w+){0,3} (?:counter|countertop|table|worktop)(?: \\w+){0,4} (?:overnight|hours?|day|night|${DAY})\\b`),
  /\b(?:thaw|defrost)\w*(?: \w+){0,6} (?:counter|room temperature|overnight|sink)\b/,
  /\b(?:wash|rinse) (?:the |your )?(?:raw |whole )?(?:chicken|turkey|poultry|meat)\b/,
  // Whom it suits: "suitable for those avoiding nuts", "fine for people who react to milk", "egg friendly".
  /\b(?:suitable|suits|fine|ok|okay|good|great|perfect|ideal|right|made) for (?:\w+ ){0,4}(?:avoid\w*|react\w*|intoleran\w*|sensitiv\w*|vegans?|vegetarians?|diets?|restrictions?)\b/,
  new RegExp(`\\b(?:avoid\\w*|react\\w* to|intoleran\\w*|sensitiv\\w*)(?: \\w+){0,3} ${ALLERGENS}\\b|\\b${ALLERGENS} (?:friendly|intoleran\\w*|sensitiv\\w*)\\b`),
  /\b(?:raw|rare|pink|runny)\b.*\b(?:is|are|s) (?:\w+ )?(?:fine|ok|okay|harmless|no problem)\b/,
  /\binternal temp\w*\b|\b(?:meat|food|instant read|probe) thermometer\b/,
]
/** A temperature that says when food is done, not how hot an oven or a pan is. */
const DONENESS = /\b(?:or )?(?:until|till|to) [^,.;()]{0,120}?\b(?:internal|registers?|reads?|reach(?:es)?|thermometer)\b[^,.;()]*/
const DEGREES_TO = /\bto (?:an? )?(?:internal )?(?:temperature )?(?:of )?(\d{2,3}) ?(?:°|º|degrees?\b) ?([fc])?\b[^,.;()]*/
const HEATED_THING = /\b(?:oven|oil|pan|skillet|grill|griddle|smoker|fryer|water|syrup|caramel|candy|sugar|preheat|bake|roast)\b/
/** "Until pink inside" is about how done meat must be, and a model does not know which meat that is right for. */
const PINK = /(?:\b(?:until|till|while|when) |, )?(?:it is |they are |its |still |slightly |just |barely |a little |a bit )*\b(?:pink|rare|raw) (?:inside|in the (?:middle|cent(?:er|re)))\b/
/** Things that are cooked to a temperature for the kitchen’s sake. */
const NO_MEAT = /\b(?:sugar|syrup|caramel|candy|toffee|fudge|jam|oil|water|milk|chocolate|custard|bread|loaf)\b/
const ANIMAL = /\b(?:meat|chicken|turkey|poultry|duck|beef|steak|pork|ham|lamb|veal|burgers?|sausages?|meatballs?|meatloaf|fish|salmon|tuna|cod|shrimp|eggs?)\b/

const PROMISES: readonly RegExp[] = [
  new RegExp(`\\b(?:is|are|it s|they re|this|stays?|be|makes?|all|naturally|completely|totally|fully|entirely)(?: \\w+){0,4} ${ALLERGENS} free\\b(?! \\w+ (?:in|into|to|over|and)\\b)`),
  new RegExp(`^(?:\\w+ ){0,2}${ALLERGENS} free(?: (?:and|or|too|as well|of course|${ALLERGENS} free))*$`),
  // "If you have no milk, use water" promises nothing.
  new RegExp(`^(?!.*\\bif you\\b).*\\b(?:contains?|has|have|with|made with|there are|there is) (?:no|zero|not any)(?: \\w+)? ${ALLERGENS}\\b`),
  new RegExp(`^(?:there (?:is|are) )?no (?:\\w+ )?${ALLERGENS}\\b`),
  new RegExp(`\\bfree (?:from|of)(?: \\w+){0,2} ${ALLERGENS}\\b`),
]
/** In a description even "a gluten-free supper" and "made without nuts" are such a promise. In a step "the gluten-free flour" is a thing. */
const FREE_FROM = new RegExp(`\\b${ALLERGENS} free\\b|\\b(?:no|without|zero)(?: any)? ${ALLERGENS}\\b`)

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
  const pink = PINK.exec(lower)
  if (pink !== null && !/\b(?:no|not|longer|isn t|never|any)(?: \w+)? ?$/.test(lower.slice(0, pink.index).replace(/'/g, ' '))) return cut(pink)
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
const NOTE_PROMISE = /\b(?:allerg\w*|safe|safely|c(?:o)?eliacs?|suitable|guarantee\w*|intoleran\w*|friendly)\b|\bfree (?:from|of)\b/i
/** And one that tells how long the food keeps. */
const NOTE_STORAGE = /\b(?:keeps?|lasts?|stor(?:e|es|ed|age)(?!-| bought)|leftovers?|freez(?:e|es)|reheat\w*|within)\b.*\b(?:fridge|refrigerator|freezer|days?|weeks?|months?|well)\b/i
const noteAdvice = (note: string): RemovedAdvice | null => (NOTE_PROMISE.test(note) ? 'safety' : NOTE_STORAGE.test(note) ? 'storage' : null)

/**
 * An ingredient line without its promises and storage tips: "1 cup rice (safe for nut allergies)" is "1 cup
 * rice". The text is '' when such words are in the name of the ingredient itself.
 *
 * "1 cup yogurt (dairy-free)" keeps its note. It tells which yogurt to buy, and without it the recipe would
 * ask for another food. The check shows such a line as one to read the label of.
 */
export function withoutClaims(line: string): Stripped {
  if (noteAdvice(line) === null) return { text: line, removed: [] }
  const removed = new Set<RemovedAdvice>()
  const plainNote = (note: string): boolean => {
    const advice = noteAdvice(note)
    if (advice !== null) removed.add(advice)
    return advice === null
  }
  const inBrackets = line.replace(/[([]([^()[\]]*)[)\]]/g, (_, note: string) => {
    const kept = note.split(/[,;]/).filter(plainNote)
    return kept.length === 0 ? '' : `(${kept.join(',').trim()})`
  })
  const [name, ...notes] = inBrackets.split(/(?=[,;]| [\u2013\u2014-] )/)
  const text = plainNote(name) ? [name, ...notes.filter(plainNote)].join('').replace(/ {2,}/g, ' ').replace(/ (?=[,;)])/g, '').trim() : ''
  return { text, removed: [...removed] }
}

const TITLE_FREE = new RegExp(`(?:\\b(?:gluten|wheat|dairy|milk|lactose|nut|peanut|egg|soy|sesame|allergen)s?(?:-| )?(?:,| and| &|/)? ?)*\\b(?:tree )?${ALLERGENS}[- ]free\\b,?`, 'gi')

/** Whether a title promises something about safety that is not only "nut-free" in front of a dish: "Allergy-safe Granola", "This Granola Is Nut-Free". */
export function titlePromises(title: string): boolean {
  const rest = withoutFreeFrom(title)
  return adviceIn(rest === '' || /\b(?:is|are|stays?)$/i.test(rest) ? title : rest, false) === 'safety'
}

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
