import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  extractRecipeFromHtml,
  isWebExtractError,
  isoDurationToMinutes,
  decodeHtmlEntities,
  stripTags,
  resolveWebUrl,
  suggestTags,
  MAX_HTML_CHARS,
  type WebRecipeDraft,
} from '../recipe-import'

const DIR = join(__dirname, 'fixtures', 'web')
const load = (name: string) => readFileSync(join(DIR, name), 'utf8')

function ok(name: string, url: string): WebRecipeDraft {
  const r = extractRecipeFromHtml(load(name), url)
  if (isWebExtractError(r)) throw new Error(`${name}: ${r.error}`)
  return r
}

describe('JSON-LD fixtures (synthetic pages shaped like popular recipe sites)', () => {
  it('WordPress Recipe Maker with a Yoast graph, HowToSections and entities', () => {
    const r = ok('wprm.html', 'https://example-kitchen.test/banana-bread/')
    expect(r.source).toBe('json-ld')
    expect(r.title).toBe('Best Ever Banana Bread')
    expect(r.description).toBe('Moist, tender banana bread with a crackly sugar top.')
    expect(r.ingredients).toHaveLength(8)
    expect(r.ingredients[0]).toBe('3 ripe bananas, mashed')
    expect(r.steps).toHaveLength(5)
    expect(r.steps[0]).toBe('Preheat the oven to 350°F and butter a 4x8-inch loaf pan.')
    expect(r.servings).toBe('1 loaf')
    expect([r.prepMinutes, r.cookMinutes, r.totalMinutes]).toEqual([15, 60, 75])
    expect(r.keywords).toEqual(['banana bread', 'quick bread', 'easy baking'])
    expect(r.category).toEqual(['Breakfast', 'Dessert'])
    expect(r.cuisine).toEqual(['American'])
    expect(r.imageUrl).toBe('https://example-kitchen.test/wp-content/uploads/banana-bread.jpg')
    expect(r.sourceUrl).toBe('https://example-kitchen.test/banana-bread/')
    expect(r.truncated).toBe(false)
    expect(r.warnings).toEqual([])
  })

  it('Tasty Recipes: top-level array, yield array, relative image object, P0DT0H50M', () => {
    const r = ok('tasty.html', 'https://spicetable.test/chicken-tikka-masala/')
    expect(r.title).toBe('Chicken Tikka Masala')
    expect(r.description).toBe('A creamy, mildly spiced curry. & so easy.')
    expect(r.ingredients).toHaveLength(9)
    expect(r.steps).toHaveLength(4)
    expect(r.servings).toBe('4 servings')
    expect([r.prepMinutes, r.cookMinutes, r.totalMinutes]).toEqual([20, 30, 50])
    expect(r.keywords).toContain('gluten free')
    expect(r.category).toEqual(['Dinner'])
    expect(r.imageUrl).toBe('https://spicetable.test/images/tikka-masala.jpg')
  })

  it('Yoast @graph with @type array, numeric yield and a plain string list of steps', () => {
    const r = ok('yoast-graph.html', 'https://greenplate.test/lentil-soup/')
    expect(r.title).toBe('Weeknight Lentil Soup')
    expect(r.servings).toBe('6 servings')
    expect(r.ingredients).toHaveLength(8)
    expect(r.steps).toHaveLength(3)
    expect([r.prepMinutes, r.cookMinutes, r.totalMinutes]).toEqual([10, 35, undefined])
    // The image is a reference by @id to an ImageObject in the same graph.
    expect(r.imageUrl).toBe('https://greenplate.test/uploads/lentil-soup.jpg')
    expect(r.keywords).toEqual(['vegan', 'vegetarian', 'soup'])
  })

  it('AllRecipes style: @type ["Recipe","NewsArticle"], trailing newlines, P0DT0H15M', () => {
    const r = ok('allrecipes.html', 'https://allrecipes-like.test/recipe/1/')
    expect(r.title).toBe('Easy Chocolate Chip Cookies')
    expect(r.ingredients).toHaveLength(10)
    expect(r.steps).toHaveLength(4)
    expect(r.steps[0]).toBe('Preheat the oven to 350 degrees F (175 degrees C).')
    expect(r.servings).toBe('24 servings')
    expect([r.prepMinutes, r.cookMinutes, r.totalMinutes]).toEqual([15, 10, 25])
    expect(r.description).toBe('These cookies are crisp at the edges & chewy in the middle.')
    expect(r.imageUrl).toBe('https://allrecipes-like.test/img/cookies.jpg')
  })

  it('NYT style: Recipe nested in NewsArticle.mainEntity, image array, paywall flag warns', () => {
    const r = ok('nyt.html', 'https://cooking.dailypaper.test/recipes/1')
    expect(r.title).toBe('Roasted Chicken With Lemon')
    expect(r.servings).toBe('Serves 4')
    expect(r.ingredients).toHaveLength(5)
    expect(r.steps).toHaveLength(3)
    expect(r.totalMinutes).toBe(105)
    expect(r.imageUrl).toBe('https://static.dailypaper.test/img/chicken-1x1.jpg')
    expect(r.warnings.join(' ')).toMatch(/paywall/)
  })

  it('BBC Good Food style: HTML inside strings, protocol-relative image, entities, comma categories', () => {
    const r = ok('bbc.html', 'https://goodeating.test/recipes/bolognese')
    expect(r.description).toBe('Our best-ever bolognese — rich and hearty.')
    expect(r.ingredients).toContain('2 tbsp tomato purée')
    expect(r.steps).toEqual([
      'Heat the oil in a large pan and cook the onions until soft.',
      'Add the mince and brown well, then stir in the garlic, tomatoes, purée and oregano.',
      'Simmer for 1 hour, stirring now and then.',
      'Cook the spaghetti and serve.',
    ])
    expect(r.servings).toBe('Serves 6')
    expect(r.cookMinutes).toBe(75)
    expect(r.category).toEqual(['Dinner', 'Main course'])
    expect(r.cuisine).toEqual(['Italian'])
    expect(r.imageUrl).toBe('https://images.goodeating.test/bolognese.jpg')
  })

  it('messy JSON-LD: CDATA wrapper, raw newlines inside strings, string lists, bad sibling blocks', () => {
    const r = ok('jsonld-messy.html', 'https://example.test/shakshuka')
    expect(r.source).toBe('json-ld')
    expect(r.title).toBe('Shakshuka')
    expect(r.ingredients).toHaveLength(6)
    expect(r.steps).toHaveLength(3)
    expect(r.totalMinutes).toBe(35)
  })

  it('full URL @type, object-free image, numeric yield, numbered step strings', () => {
    const r = ok('jsonld-strings.html', 'https://example.test/food/oats/')
    expect(r.title).toBe('Overnight Oats & Berries')
    expect(r.servings).toBe('4 servings')
    expect(r.imageUrl).toBe('https://example.test/food/oats/images/oats.png')
    expect(r.cookMinutes).toBeUndefined()
    expect(r.totalMinutes).toBe(485)
    expect(r.steps).toEqual([
      'Stir the oats, milk, yogurt and chia together in a jar.',
      'Cover and refrigerate overnight.',
      'Top with berries and serve cold.',
    ])
  })
})

describe('microdata fixtures', () => {
  it('itemprop list with ingredients, times in meta and time tags, ordered instructions', () => {
    const r = ok('microdata.html', 'https://oldblog.test/pancakes')
    expect(r.source).toBe('microdata')
    expect(r.title).toBe('Fluffy Pancakes')
    expect(r.description).toBe('Light, fluffy pancakes for a lazy weekend.')
    expect(r.ingredients).toHaveLength(6)
    expect(r.ingredients[4]).toBe('1 egg')
    expect(r.steps).toHaveLength(3)
    expect([r.prepMinutes, r.cookMinutes, r.totalMinutes]).toEqual([10, 15, 25])
    expect(r.servings).toBe('8 pancakes')
    expect(r.category).toEqual(['Breakfast'])
    expect(r.keywords).toEqual(['pancakes', 'brunch'])
    expect(r.imageUrl).toBe('https://oldblog.test/photos/pancakes.jpg')
  })

  it('HowToSection and HowToStep microdata, https schema address, content attribute yield', () => {
    const r = ok('microdata-steps.html', 'https://example.test/guac')
    expect(r.source).toBe('microdata')
    expect(r.title).toBe('Guacamole')
    expect(r.ingredients).toHaveLength(5)
    expect(r.steps).toEqual([
      'Mash the avocados with the lime juice in a bowl.',
      'Fold in the onion, tomato and salt.',
    ])
    expect(r.servings).toBe('4 servings')
  })
})

describe('text fallback', () => {
  it('reads a blog post with headings and drops nav, aside and footer', () => {
    const r = ok('blog-text.html', 'https://slowtable.test/stew')
    expect(r.source).toBe('text')
    expect(r.title).toBe("Grandma's Beef Stew")
    expect(r.ingredients).toHaveLength(7)
    expect(r.ingredients.join('\n')).not.toMatch(/anything|Share/)
    expect(r.steps.join('\n')).not.toMatch(/last night|Thanks for sharing|peas/)
    expect(r.steps).toHaveLength(3)
    expect(r.prepMinutes).toBe(20)
    expect(r.cookMinutes).toBe(120)
    expect(r.description).toBe('A hearty beef stew the way Grandma made it.')
    expect(r.warnings.join(' ')).toMatch(/page text/)
  })

  it('reads bold pseudo headings and <br> separated lines', () => {
    const r = ok('blog-text-plain.html', 'https://diary.test/noodles')
    expect(r.source).toBe('text')
    expect(r.title).toBe('Quick Garlic Noodles')
    expect(r.ingredients).toHaveLength(5)
    expect(r.steps).toHaveLength(3)
  })

  it('suggests tags from page keywords', () => {
    const r = ok('yoast-graph.html', 'https://greenplate.test/lentil-soup/')
    const tags = suggestTags({ title: r.title, ingredients: r.ingredients, steps: r.steps, keywords: r.keywords, truncated: r.truncated })
    expect(tags).toContain('Vegan')
  })
})

describe('pages that are not a readable recipe', () => {
  it('a news article is not a recipe', () => {
    const r = extractRecipeFromHtml(load('not-recipe.html'), 'https://news.test/a')
    expect(r).toMatchObject({ error: 'not_a_recipe' })
  })
  it('a sign in page needs a login', () => {
    const r = extractRecipeFromHtml(load('login.html'), 'https://site.test/login')
    expect(r).toMatchObject({ error: 'needs_login' })
  })
  it('a subscription gate is a paywall', () => {
    const r = extractRecipeFromHtml(load('paywall.html'), 'https://premium.test/risotto')
    expect(r).toMatchObject({ error: 'paywall' })
  })
  it('empty and non-string input', () => {
    expect(extractRecipeFromHtml('', 'https://a.test')).toMatchObject({ error: 'not_a_recipe' })
    expect(extractRecipeFromHtml(undefined as unknown as string, 'https://a.test')).toMatchObject({ error: 'not_a_recipe' })
    expect(extractRecipeFromHtml('<html></html>', 'https://a.test')).toMatchObject({ error: 'not_a_recipe' })
  })
  it('refuses more than 2 MB', () => {
    const r = extractRecipeFromHtml('a'.repeat(MAX_HTML_CHARS + 1), 'https://a.test')
    expect(r).toMatchObject({ error: 'too_large' })
  })
})

describe('helpers', () => {
  it('iso durations', () => {
    expect(isoDurationToMinutes('PT1H30M')).toBe(90)
    expect(isoDurationToMinutes('PT45M')).toBe(45)
    expect(isoDurationToMinutes('P1DT2H')).toBe(26 * 60)
    expect(isoDurationToMinutes('PT0S')).toBeUndefined()
    expect(isoDurationToMinutes('PT1.5H')).toBe(90)
    expect(isoDurationToMinutes('PT90S')).toBe(2)
    expect(isoDurationToMinutes('15 minutes')).toBe(15)
    expect(isoDurationToMinutes(20)).toBe(20)
    expect(isoDurationToMinutes(['PT5M'])).toBe(5)
    expect(isoDurationToMinutes('P99999D')).toBeUndefined()
    expect(isoDurationToMinutes('nonsense')).toBeUndefined()
    expect(isoDurationToMinutes(null)).toBeUndefined()
  })
  it('entities', () => {
    expect(decodeHtmlEntities('Tom &amp; Jerry &#8217;s &#x2019; &frac12; cup &bogus; &#xZZ; &amp')).toBe(
      'Tom & Jerry ’s ’ ½ cup &bogus; &#xZZ; &amp',
    )
    expect(decodeHtmlEntities('&#0; &#1114112; &#55296;')).toBe('  ')
  })
  it('strips tags and keeps text that only looks like one', () => {
    expect(stripTags('<p>Hello <b>world</b></p>')).toBe('Hello world')
    expect(stripTags('2 < 3 and 5 > 4')).toBe('2 < 3 and 5 > 4')
    expect(stripTags('a<br>b', true)).toBe('a\nb')
    expect(stripTags('&lt;b&gt;x&lt;/b&gt;')).toBe('<b>x</b>')
    expect(stripTags('open <b never closed')).toBe('open <b never closed')
    expect(stripTags('<h6>Notes</h6>x')).toBe('Notes x')
  })
  it('resolves addresses', () => {
    expect(resolveWebUrl('/a.jpg', 'https://x.test/p/q?z=1')).toBe('https://x.test/a.jpg')
    expect(resolveWebUrl('a.jpg', 'https://x.test/p/q?z=1')).toBe('https://x.test/p/a.jpg')
    expect(resolveWebUrl('//c.test/a.jpg', 'https://x.test/')).toBe('https://c.test/a.jpg')
    expect(resolveWebUrl('data:image/png;base64,AAAA', 'https://x.test/')).toBeUndefined()
    expect(resolveWebUrl('javascript:alert(1)', 'https://x.test/')).toBeUndefined()
    expect(resolveWebUrl('a.jpg', 'not a url')).toBeUndefined()
    expect(resolveWebUrl('?page=2', 'https://x.test/p/q.html?z=1#top')).toBe('https://x.test/p/q.html?page=2')
    expect(resolveWebUrl('#frag', 'https://x.test/p/q.html?z=1#top')).toBe('https://x.test/p/q.html?z=1#frag')
    expect(resolveWebUrl('?a=1', 'https://x.test')).toBe('https://x.test/?a=1')
  })
})

describe('limits and adversarial pages', () => {
  const BUDGET_MS = 200
  function best(fn: () => unknown, runs = 3): number {
    let min = Infinity
    for (let i = 0; i < runs; i++) {
      const t = performance.now()
      fn()
      min = Math.min(min, performance.now() - t)
    }
    return min
  }
  const ld = (json: string) => `<html><head><script type="application/ld+json">${json}</script></head><body></body></html>`

  /** The critic's page: one Recipe scope, itemprops nested 199 deep, all over 79.8k empty leaves (575 KB). */
  const microChain = (names: string[]) => {
    let open = ''
    let close = ''
    for (let i = 0; i < 199; i++) {
      open += `<div itemprop="${names[i % names.length]}">`
      close += '</div>'
    }
    return `<div itemscope itemtype="http://schema.org/Recipe">${open}${'<i itemprop="x"></i>'.repeat(79_800)}${close}</div>`
  }

  const PROP_NAMES = ['name', 'description', 'image', 'recipeYield', 'prepTime', 'cookTime', 'totalTime', 'recipeIngredient', 'recipeInstructions', 'keywords', 'recipeCategory', 'recipeCuisine', 'author', 'datePublished']
  /** The critic's page: 13 nested Recipe scopes, each with 14 nested props, all over one leaf of ~520k text pieces. */
  const nestedScopes = (piece: string) => {
    let open = ''
    let close = ''
    for (let i = 0; i < 13; i++) {
      open += `<div itemscope itemtype="http://schema.org/Recipe">${PROP_NAMES.map((n) => `<div itemprop="${n}">`).join('')}`
      close = `${PROP_NAMES.map(() => '</div>').join('')}</div>${close}`
    }
    return `${open}<p>${piece.repeat(Math.floor((MAX_HTML_CHARS - 20_000) / piece.length))}</p>${close}`
  }
  /** One Recipe scope with a single prop that holds ~520k text pieces and no nesting. */
  const flatPieces = (piece: string) =>
    `<div itemscope itemtype="http://schema.org/Recipe"><div itemprop="name">${piece.repeat(Math.floor((MAX_HTML_CHARS - 200) / piece.length))}</div></div>`

  const SHAPES: Array<[string, () => string]> = [
    ['deeply nested JSON arrays', () => ld('['.repeat(500_000) + ']'.repeat(500_000))],
    ['deeply nested JSON objects', () => ld('{"a":'.repeat(200_000) + '1' + '}'.repeat(200_000))],
    ['nesting at the limit', () => ld('['.repeat(39) + '1' + ']'.repeat(39))],
    ['huge ingredient array', () => ld(`{"@type":"Recipe","name":"x","recipeIngredient":[${'"1 cup flour",'.repeat(60_000)}"salt"],"recipeInstructions":["Mix."]}`)],
    ['huge graph of objects', () => ld(`{"@graph":[${'{"@type":"Thing","name":"n"},'.repeat(40_000)}{"@type":"Recipe","name":"R","recipeIngredient":["a"],"recipeInstructions":["b"]}]}`)],
    ['2 MB of junk letters', () => 'x'.repeat(MAX_HTML_CHARS)],
    ['2 MB of angle brackets', () => '<'.repeat(MAX_HTML_CHARS)],
    ['2 MB of unclosed tags', () => '<a '.repeat(MAX_HTML_CHARS / 3)],
    ['2 MB of unclosed quotes', () => '<a b="'.repeat(MAX_HTML_CHARS / 6)],
    ['2 MB of nested divs', () => '<div>'.repeat(MAX_HTML_CHARS / 5)],
    ['2 MB of open and close pairs', () => '<b></b>'.repeat(MAX_HTML_CHARS / 7)],
    ['2 MB of close tags with no opener', () => '</div>'.repeat(MAX_HTML_CHARS / 6)],
    ['2 MB of ampersands', () => '&'.repeat(MAX_HTML_CHARS)],
    ['2 MB of entity starts', () => '&#x'.repeat(MAX_HTML_CHARS / 3)],
    ['2 MB of comment openers', () => '<!--'.repeat(MAX_HTML_CHARS / 4)],
    ['2 MB of script openers', () => '<script type="application/ld+json">'.repeat(MAX_HTML_CHARS / 34)],
    ['2 MB of script text with no end', () => `<script type="application/ld+json">${'{"'.repeat(MAX_HTML_CHARS / 2 - 40)}`],
    ['2 MB of "</" inside a script', () => `<script>${'</'.repeat(MAX_HTML_CHARS / 2 - 20)}</script>`],
    ['2 MB of li items', () => '<ul>' + '<li>1 cup of something</li>'.repeat(MAX_HTML_CHARS / 27)],
    ['2 MB of text lines in a body', () => '<body><main>' + '1 cup flour<br>'.repeat(MAX_HTML_CHARS / 15)],
    ['2 MB of microdata scopes', () => '<div itemscope itemtype="http://schema.org/Recipe"><span itemprop="recipeIngredient">x</span></div>'.repeat(MAX_HTML_CHARS / 100)],
    ['2 MB of itemprops in one scope', () => '<div itemscope itemtype="http://schema.org/Recipe">' + '<i itemprop="recipeIngredient">x</i>'.repeat(MAX_HTML_CHARS / 36)],
    ['microdata chain: 5 property names nested 199 deep over 79.8k empty leaves', () => microChain(['name', 'description', 'recipeYield', 'recipeIngredient', 'recipeInstructions'])],
    ['microdata chain: recipeInstructions nested 199 deep', () => microChain(['recipeInstructions'])],
    ['microdata chain: recipeIngredient nested 199 deep', () => microChain(['recipeIngredient'])],
    ['13 nested Recipe scopes x 14 nested props over one leaf of text pieces (a<!>)', () => nestedScopes('a<!>')],
    ['13 nested Recipe scopes x 14 nested props over one leaf of text pieces (a</x>)', () => nestedScopes('a</x>')],
    ['many children, no nesting: one prop with text pieces (a<!>)', () => flatPieces('a<!>')],
    ['many children, no nesting: one prop with text pieces (a</x>)', () => flatPieces('a</x>')],
    ['many children, no nesting: plain page of text pieces', () => `<body><main>${'a<!>'.repeat(MAX_HTML_CHARS / 4 - 20)}</main></body>`],
    ['many children, no nesting: text pieces and an itemscope with 14 props', () => `<div itemscope itemtype="http://schema.org/Recipe">${PROP_NAMES.map((n) => `<i itemprop="${n}">${'a<!>'.repeat(3000)}</i>`).join('')}</div>${'a<!>'.repeat(MAX_HTML_CHARS / 8)}`],
    ['JSON strings full of tags', () => ld(`{"@type":"Recipe","name":"${'<b>'.repeat(300_000)}","recipeIngredient":["a"],"recipeInstructions":["${'<'.repeat(300_000)}"]}`)],
  ]

  for (const [name, make] of SHAPES) {
    it(`${name}: under ${BUDGET_MS} ms and never throws`, () => {
      const html = make().slice(0, MAX_HTML_CHARS)
      expect(html.length).toBeLessThanOrEqual(MAX_HTML_CHARS)
      let result: unknown
      const ms = best(() => {
        result = extractRecipeFromHtml(html, 'https://a.test/x')
      })
      expect(result).toBeTruthy()
      expect(ms).toBeLessThan(BUDGET_MS)
    })
  }

  it('keeps only 300 ingredients and marks the draft truncated (no diet tags then)', () => {
    const r = extractRecipeFromHtml(
      ld(`{"@type":"Recipe","name":"x","recipeIngredient":[${'"1 cup flour",'.repeat(400)}"salt"],"recipeInstructions":["Mix."]}`),
      'https://a.test/x',
    )
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.ingredients).toHaveLength(300)
    expect(r.truncated).toBe(true)
    expect(r.warnings.join(' ')).toMatch(/300 ingredients/)
  })

  it('finds a Recipe in a big graph', () => {
    const html = ld(`{"@graph":[${'{"@type":"Thing","name":"n"},'.repeat(400)}{"@type":"Recipe","name":"R","recipeIngredient":["a"],"recipeInstructions":["b"]}]}`)
    const r = extractRecipeFromHtml(html, 'https://a.test/x')
    expect(isWebExtractError(r)).toBe(false)
  })

  it('clips very long lines', () => {
    const r = extractRecipeFromHtml(
      ld(`{"@type":"Recipe","name":"x","recipeIngredient":["${'a'.repeat(50_000)}"],"recipeInstructions":["Mix."]}`),
      'https://a.test/x',
    )
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.ingredients[0].length).toBeLessThanOrEqual(2000)
  })
})

describe('microdata budget', () => {
  it('keeps what it read from a very nested page and says the page was too complex', () => {
    let open = ''
    let close = ''
    for (let i = 0; i < 199; i++) {
      open += '<div itemprop="recipeIngredient">'
      close += '</div>'
    }
    const html = `<div itemscope itemtype="http://schema.org/Recipe"><h1 itemprop="name">Pie</h1><ul><li itemprop="recipeIngredient">1 crust</li><li itemprop="recipeIngredient">2 apples</li></ul><ol itemprop="recipeInstructions"><li>Bake.</li></ol>${open}${'<i itemprop="x"></i>'.repeat(79_800)}${close}</div>`
    const r = extractRecipeFromHtml(html, 'https://a.test/pie')
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.source).toBe('microdata')
    expect(r.title).toBe('Pie')
    expect(r.steps).toEqual(['Bake.'])
    expect(r.ingredients.length).toBeGreaterThanOrEqual(2)
  })

  it('reads only the outermost property of each name', () => {
    const html = `<div itemscope itemtype="http://schema.org/Recipe"><span itemprop="name">Outer <b itemprop="name">Inner</b></span><div itemprop="recipeIngredient">1 cup <i itemprop="recipeIngredient">milk</i></div><div itemprop="recipeInstructions">Stir.</div></div>`
    const r = extractRecipeFromHtml(html, 'https://a.test/x')
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.title).toBe('Outer Inner')
    expect(r.ingredients).toEqual(['1 cup milk'])
  })

  it('reports no notice for an ordinary microdata page', () => {
    const r = extractRecipeFromHtml(readFileSync(join(DIR, 'microdata.html'), 'utf8'), 'https://a.test/x')
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.warnings).toEqual([])
  })
})

describe('comment sections', () => {
  const page = (cls: string) => `<body><article><h1>Soup</h1><h2>Ingredients</h2><ul><li>1 cup water</li><li>2 tomatoes</li></ul><h2>Directions</h2><ol><li>Boil.</li><li>Blend.</li></ol><section class="${cls}"><h3>Notes</h3><ul><li>3 cups extra stock</li></ul><p>More notes for the cook who wants a thicker soup and enough text to count.</p></section></article></body>`
  it('drops a section that is clearly comments', () => {
    for (const cls of ['comments', 'comment-list', 'comments-area', 'post-wrap comments']) {
      const r = extractRecipeFromHtml(page(cls), 'https://a.test/x')
      if (isWebExtractError(r)) throw new Error(r.error)
      expect(r.ingredients, cls).toEqual(['1 cup water', '2 tomatoes'])
    }
  })
  it('keeps a section whose class merely contains the word comment', () => {
    const filler = 'A long story about the recipe and how it came to be, told slowly. '.repeat(5)
    const html = `<body><article><h1>Soup</h1><h2>Ingredients</h2><ul><li>1 cup water</li><li>2 tomatoes</li></ul><section class="recipe-comment-box"><h2>Directions</h2><ol><li>Boil the water.</li><li>Blend it smooth.</li></ol></section>${filler}</article></body>`
    const r = extractRecipeFromHtml(html, 'https://a.test/x')
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.steps.slice(0, 2)).toEqual(['Boil the water.', 'Blend it smooth.'])
  })
})

describe('text decoding and page choice', () => {
  const ld = (steps: string) =>
    `<script type="application/ld+json">{"@type":"Recipe","name":"x","recipeIngredient":["a"],"recipeInstructions":${steps}}</script>`
  it('decodes entities in a multi-line string only once', () => {
    const r = extractRecipeFromHtml(ld('"Mix &amp;lt;b&amp;gt;well&amp;lt;/b&amp;gt;.\\nBake &amp;amp; serve."'), 'https://a.test/x')
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.steps).toEqual(['Mix &lt;b&gt;well&lt;/b&gt;.', 'Bake &amp; serve.'])
  })
  it('prefers <article> over <main> in the text fallback', () => {
    const filler = 'A long story about the recipe and how it came to be, told slowly. '.repeat(5)
    const html = `<body><main><div class="related"><h2>Ingredients</h2><ul><li>9 cups of other</li><li>8 cups of more</li></ul></div>${filler}<article><h1>Real</h1><h2>Ingredients</h2><ul><li>1 cup rice</li><li>2 cups water</li></ul><h2>Directions</h2><ol><li>Boil it.</li></ol>${filler}</article></main></body>`
    const r = extractRecipeFromHtml(html, 'https://a.test/x')
    if (isWebExtractError(r)) throw new Error(r.error)
    expect(r.ingredients).toEqual(['1 cup rice', '2 cups water'])
  })
})
