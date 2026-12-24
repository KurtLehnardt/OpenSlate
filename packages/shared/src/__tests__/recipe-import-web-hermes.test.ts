import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findHermes, runBodyInHermes, srcPath } from './fixtures/hermes-harness'
import { perfBudget } from './perf-budget'

/**
 * The web page reader runs in Hermes on the iPad. Hermes is several times slower than
 * V8 (strings, regexes, JSON.parse), so the adversarial pages are also timed in the real
 * VM. Skipped, with a printed warning, when the `hermes` CLI is not installed
 * (react-native ships it for macOS only).
 */
const hermes = findHermes()
if (!hermes) {
  console.warn(
    '[recipe-import web] SKIPPED: the Hermes timing tests need the `hermes` CLI from react-native/sdks/hermesc. ' +
      `None was found for ${process.platform} (react-native ships it for macOS only, so on Linux CI the page reader is timed on Node only).`,
  )
}

const BASE_BUDGET_MS = 1500
const BUDGET_MS = perfBudget(BASE_BUDGET_MS)
const MAX = 2 * 1024 * 1024
const FIXTURES = ['wprm.html', 'tasty.html', 'yoast-graph.html', 'allrecipes.html', 'nyt.html', 'bbc.html', 'microdata.html', 'microdata-steps.html', 'blog-text.html', 'blog-text-plain.html', 'jsonld-messy.html', 'jsonld-strings.html']

const BODY = `
var MAX = ${MAX};
function ld(json) { return '<html><head><script type="application/ld+json">' + json + '</script></head><body></body></html>'; }
function microChain(names) {
  var open = '', close = '';
  for (var i = 0; i < 199; i++) { open += '<div itemprop="' + names[i % names.length] + '">'; close += '</div>'; }
  return '<div itemscope itemtype="http://schema.org/Recipe">' + open + '<i itemprop="x"></i>'.repeat(79800) + close + '</div>';
}
var PROP_NAMES = ['name', 'description', 'image', 'recipeYield', 'prepTime', 'cookTime', 'totalTime', 'recipeIngredient', 'recipeInstructions', 'keywords', 'recipeCategory', 'recipeCuisine', 'author', 'datePublished'];
function nestedScopes(piece) {
  var open = '', close = '', i;
  var props = PROP_NAMES.map(function (n) { return '<div itemprop="' + n + '">'; }).join('');
  var closes = PROP_NAMES.map(function () { return '</div>'; }).join('');
  for (i = 0; i < 13; i++) { open += '<div itemscope itemtype="http://schema.org/Recipe">' + props; close = closes + '</div>' + close; }
  return open + '<p>' + piece.repeat(Math.floor((MAX - 20000) / piece.length)) + '</p>' + close;
}
function flatPieces(piece) {
  return '<div itemscope itemtype="http://schema.org/Recipe"><div itemprop="name">' + piece.repeat(Math.floor((MAX - 200) / piece.length)) + '</div></div>';
}
var shapes = [
  ['deeply nested JSON arrays', function () { return ld('['.repeat(500000) + ']'.repeat(500000)); }],
  ['deeply nested JSON objects', function () { return ld('{"a":'.repeat(200000) + '1' + '}'.repeat(200000)); }],
  ['huge ingredient array', function () { return ld('{"@type":"Recipe","name":"x","recipeIngredient":[' + '"1 cup flour",'.repeat(60000) + '"salt"],"recipeInstructions":["Mix."]}'); }],
  ['2 MB of junk letters', function () { return 'x'.repeat(MAX); }],
  ['2 MB of angle brackets', function () { return '<'.repeat(MAX); }],
  ['2 MB of unclosed tags', function () { return '<a '.repeat(MAX / 3); }],
  ['2 MB of nested divs', function () { return '<div>'.repeat(MAX / 5); }],
  ['2 MB of open and close pairs', function () { return '<b></b>'.repeat(MAX / 7); }],
  ['2 MB of ampersands', function () { return '&'.repeat(MAX); }],
  ['2 MB of entity starts', function () { return '&#x'.repeat(MAX / 3); }],
  ['2 MB of script openers', function () { return '<script type="application/ld+json">'.repeat(MAX / 35); }],
  ['2 MB of li items', function () { return '<ul>' + '<li>1 cup of something</li>'.repeat(MAX / 27); }],
  ['2 MB of text lines in a body', function () { return '<body><main>' + '1 cup flour<br>'.repeat(MAX / 16); }],
  ['2 MB of itemprops in one scope', function () { return '<div itemscope itemtype="http://schema.org/Recipe">' + '<i itemprop="recipeIngredient">x</i>'.repeat(MAX / 37); }],
  ['microdata chain: 5 names x 199 + 79.8k leaves', function () { return microChain(['name', 'description', 'recipeYield', 'recipeIngredient', 'recipeInstructions']); }],
  ['microdata chain: recipeInstructions x 199', function () { return microChain(['recipeInstructions']); }],
  ['microdata chain: recipeIngredient x 199', function () { return microChain(['recipeIngredient']); }],
  ['13 nested scopes x 14 nested props over text pieces (a<!>)', function () { return nestedScopes('a<!>'); }],
  ['13 nested scopes x 14 nested props over text pieces (a</x>)', function () { return nestedScopes('a</x>'); }],
  ['many children, no nesting (a<!>)', function () { return flatPieces('a<!>'); }],
  ['many children, no nesting (a</x>)', function () { return flatPieces('a</x>'); }],
  ['plain page of text pieces', function () { return '<body><main>' + 'a<!>'.repeat(MAX / 4 - 20) + '</main></body>'; }],
  ['text pieces and an itemscope with 14 props', function () { return '<div itemscope itemtype="http://schema.org/Recipe">' + PROP_NAMES.map(function (n) { return '<i itemprop="' + n + '">' + 'a<!>'.repeat(3000) + '</i>'; }).join('') + '</div>' + 'a<!>'.repeat(MAX / 8); }],
  ['JSON strings full of tags', function () { return ld('{"@type":"Recipe","name":"' + '<b>'.repeat(300000) + '","recipeIngredient":["a"],"recipeInstructions":["' + '<'.repeat(300000) + '"]}'); }]
];
for (var i = 0; i < shapes.length; i++) {
  var html = shapes[i][1]().slice(0, MAX), best = 1e9;
  for (var r = 0; r < 3; r++) {
    var t = Date.now();
    __entry.extractRecipeFromHtml(html, 'https://a.test/x');
    var d = Date.now() - t;
    if (d < best) best = d;
  }
  print(JSON.stringify({ name: shapes[i][0], ms: best, len: html.length }));
}
var pages = ${JSON.stringify(FIXTURES.map((f) => readFileSync(join(__dirname, 'fixtures', 'web', f), 'utf8')))};
for (var j = 0; j < pages.length; j++) {
  var res = __entry.extractRecipeFromHtml(pages[j], 'https://a.test/x');
  print(JSON.stringify({ page: j, result: res }));
}
`

describe.skipIf(!hermes)('Hermes engine (the VM the Expo app runs)', () => {
  it(`reads adversarial pages in under ${BASE_BUDGET_MS} ms each`, () => {
    const lines = runBodyInHermes(hermes!, srcPath('recipe-import/web.ts'), BODY)
    const results = lines
      .filter((l) => l.startsWith('{"name"'))
      .map((l) => JSON.parse(l) as { name: string; ms: number; len: number })
    expect(results.length).toBe(24)
    const sorted = [...results].sort((a, b) => b.ms - a.ms)
    // HERMES_TIMINGS=/path writes every timing there (vitest hides console output of passing tests).
    if (process.env.HERMES_TIMINGS) writeFileSync(process.env.HERMES_TIMINGS, JSON.stringify(sorted, null, 1))
    console.log(`Hermes, worst pages: ${sorted.slice(0, 5).map((r) => `${r.name} ${r.ms} ms`).join('; ')}`)
    for (const r of results) {
      expect(r.len, r.name).toBeLessThanOrEqual(MAX)
      expect(r.ms, r.name).toBeLessThan(BUDGET_MS)
    }
  }, 600_000)

  it('gives the same recipes as Node for every fixture page', async () => {
    const lines = runBodyInHermes(hermes!, srcPath('recipe-import/web.ts'), BODY)
    const pages = lines.filter((l) => l.startsWith('{"page"')).map((l) => JSON.parse(l) as { page: number; result: unknown })
    expect(pages).toHaveLength(FIXTURES.length)
    const { extractRecipeFromHtml } = await import('../recipe-import')
    FIXTURES.forEach((f, idx) => {
      const html = readFileSync(join(__dirname, 'fixtures', 'web', f), 'utf8')
      const node = JSON.parse(JSON.stringify(extractRecipeFromHtml(html, 'https://a.test/x')))
      expect(pages[idx].result, f).toEqual(node)
    })
  }, 600_000)
})
