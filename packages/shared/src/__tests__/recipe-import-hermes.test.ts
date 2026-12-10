import { describe, it, expect } from 'vitest'
import { findHermes, runBodyInHermes, srcPath } from './fixtures/hermes-harness'
import { perfBudget } from './perf-budget'

/**
 * The Expo app runs Hermes, whose regex engine and string concatenation are slower
 * than V8's (shapes that took 30 ms on Node took 18 s on Hermes). So the 100 KB
 * adversarial shapes are also timed in the real Hermes VM. Skipped, with a printed
 * warning, when the `hermes` CLI is not installed (react-native ships it for macOS only).
 */
const hermes = findHermes()
if (!hermes) {
  console.warn(
    '[recipe-import] SKIPPED: the Hermes timing tests need the `hermes` CLI from react-native/sdks/hermesc. ' +
      `None was found for ${process.platform} (react-native ships it for macOS only, so on Linux CI the parser is timed on Node only).`,
  )
}

const BASE_BUDGET_MS = 500
const BUDGET_MS = perfBudget(BASE_BUDGET_MS)

/** ES5 script run inside Hermes after the recipe-import module is loaded as __entry. */
const BODY = `
var K = 100000;
function fill(unit, prefix) { var s = prefix || ''; while (s.length < K) s += unit; return s.slice(0, K); }
function rep(s, n) { var o = ''; for (var i = 0; i < n; i++) o += s; return o; }
var spaces = function (n) { return rep(' ', n); };
var shapes = [
  ['running head alt 2', fill('A' + spaces(117) + 'x\\n')],
  ['running head alt 1', fill('1   A' + spaces(112) + '5x\\n')],
  ['running heads', fill('THE FAMILY KITCHEN' + spaces(90) + '142\\n')],
  ['unclosed bold', fill('**' + rep('a', 199) + ' ')],
  ['bold labels', fill('**Prep time:** 5 minutes\\n')],
  ['bare ingredient chain', 'Soup\\n1 cup water\\n' + fill('salt\\n').slice(0, K - 20)],
  ['paren continuation (ingredients)', ('Soup\\nIngredients\\n1 cup flour (\\n' + fill('and more\\n')).slice(0, K)],
  ['inch chain (open-ended item)', ('Soup\\nIngredients\\n1 cup 1-inch\\n' + fill('cubes of it 2 inch\\n')).slice(0, K)],
  ['paren continuation (no headings)', ('Soup\\n1 cup flour (\\n' + fill('and more\\n')).slice(0, K)],
  ['steps with no end punctuation', ('Soup\\nIngredients\\n1 cup water\\nDirections\\n' + fill('stir it well\\n')).slice(0, K)],
  ['steps, lowercase continuation', ('Soup\\nIngredients\\n1 cup water\\nDirections\\n' + fill('stir it well.\\n')).slice(0, K)],
  ['one long step line', 'Soup\\nIngredients\\n1 cup water\\nDirections\\n' + fill('stir it well and ').slice(0, K - 50)],
  ['numbered step continuation', ('Soup\\nIngredients\\n1 cup water\\nDirections\\n1. Stir\\n' + fill('and keep going\\n')).slice(0, K)],
  ['arabic with direction marks', fill('\\u200F\\u0627\\u0644\\u0645\\u0643\\u0648\\u0646\\u0627\\u062A\\n\\u200F\\u0662 \\u0643\\u0648\\u0628 \\u0637\\u062D\\u064A\\u0646\\n')],
  ['cyrillic headings', fill('\\u0418\\u043D\\u0433\\u0440\\u0435\\u0434\\u0438\\u0435\\u043D\\u0442\\u044B:\\n200 \\u0433 \\u043C\\u0443\\u043A\\u0438\\n')],
  ['japanese headings', fill('\\u6750\\u6599\\uFF082\\u4EBA\\u5206\\uFF09\\n\\u4F5C\\u308A\\u65B9\\n')],
  ['heading with brackets', fill('Ingredients (serves 4)\\n(1 (2 (3\\n')],
  ['hyphen join chain', fill('abc-\\ndef-\\n')],
  ['one long hyphen line', fill('ab-').slice(0, K - 3) + '\\ncd'],
  ['spaces and tabs', fill(' \\t \\t1\\t \\t a\\n')],
  ['serves chain', fill('Serves 4 people Makes 12 cookies ')],
  ['time chain on one line', fill('Prep 1 hr 2 min 3 hrs 4 mins and ')],
  ['open parentheses', fill('(1 (2 (3 ')],
  ['inch tail', fill('1 inch ')],
  ['quantities with no unit', fill('12 ')],
  ['bullet letters', fill('o e o e ')],
  ['animal words', fill('chicken beef anchovies vegan vegetarian ')],
  ['negated vegan claims', 'Vegan ' + fill('not vegan non-vegan ')],
  ['ingredient lines', 'Soup\\nIngredients\\n' + fill('1 1/2 cups all-purpose flour, sifted\\n')],
  ['numbered ingredient lines', fill('1. 2 cups flour\\n')],
  ['many tiny lines', fill('\\u6750\\u6599\\n\\u6C34\\n')]
];
for (var i = 0; i < shapes.length; i++) {
  var name = shapes[i][0], text = shapes[i][1].slice(0, K), best = 1e9, p;
  for (var r = 0; r < 3; r++) {
    var t = Date.now();
    p = __entry.parseRecipeText(text);
    __entry.suggestTags(p);
    var d = Date.now() - t;
    if (d < best) best = d;
  }
  print(JSON.stringify({ name: name, ms: best, len: text.length }));
}
`

describe.skipIf(!hermes)('Hermes engine (the VM the Expo app runs)', () => {
  it(`parses and tags 100 KB adversarial shapes in under ${BASE_BUDGET_MS} ms each`, () => {
    const lines = runBodyInHermes(hermes!, srcPath('recipe-import/index.ts'), BODY)
    const results = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as { name: string; ms: number; len: number })
    expect(results.length).toBeGreaterThanOrEqual(30)
    const sorted = [...results].sort((a, b) => b.ms - a.ms)
    console.info(`Hermes, worst shapes: ${sorted.slice(0, 5).map((r) => `${r.name} ${r.ms} ms`).join('; ')}`)
    for (const r of results) {
      expect(r.len, r.name).toBeLessThanOrEqual(100_000)
      expect(r.ms, r.name).toBeLessThan(BUDGET_MS)
    }
  }, 600_000)

  it('gives the same recipe as Node', () => {
    const text = 'Beef Stew\nIngredients\n2 pounds beef chuck, cut into 1-inch\ncubes\n1 onion (\nchopped)\nDirections\nBrown the beef.\nThen add the onion.'
    const out = runBodyInHermes(hermes!, srcPath('recipe-import/index.ts'), `print(JSON.stringify(__entry.parseRecipeText(${JSON.stringify(text)})))`)
    expect(out).toHaveLength(1)
    return import('../recipe-import').then(({ parseRecipeText }) => {
      expect(JSON.parse(out[0])).toEqual(JSON.parse(JSON.stringify(parseRecipeText(text))))
    })
  }, 120_000)
})
