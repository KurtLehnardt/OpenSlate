/**
 * The words `checkGeneratedRecipe` reads a recipe with. No list of foods is ever complete, so the check
 * works the other way round: a word outside the ingredient list stays silent only when it is a harmless
 * kitchen word, or when a line of the ingredient list explains it. Every other word is shown.
 *
 * KITCHEN_WORDS what a recipe says that is never a food: verbs, tools, times, sizes, little words.
 * EXPLAINED_BY words that can be a food or not ("crumbs", "the filling", "slices"), and what must be in
 *   the list, or be done in a step, so that they are none.
 * ACTION_WORDS verbs that are also a food ("cream", "bread").
 * FOODS a food by its plain name. One that a step uses must be in the ingredient list.
 * MIXED_PRODUCTS a bought mixture whose contents the name does not tell ("read the label").
 * DISHES a finished dish ("a salad"). Known, but not an ingredient.
 * PARTS shapes, parts and kinds of food ("the patties", "the vegetables").
 * QUALIFIERS words that make another product of a food ("whole milk", "white chocolate").
 *
 * None of these lists decides about an allergy or a diet. That is `eligibility.ts`, with the lists of
 * `analyze.ts`, `more-names.ts`, `dietary.ts` and `recipe-import/diet.ts`. A word that is missing here is
 * shown once too often; a word that is wrongly in KITCHEN_WORDS is a food nobody sees. So no food may be
 * in KITCHEN_WORDS (tested against every allergen and diet list).
 */
import { nameWords } from '../ingredients/normalize'
import { singularizeWord } from '../ingredients'
import { lazyList, lazyMap, lazySet, type WordMap, type WordSet } from './lazy'

/** The words of a text in the form all lists here are compared in: no accents, lower case, singular. */
export const wordsIn = (text: string): string[] => nameWords(text).map(singularizeWord)

const phrases = (text: string): string[] => text.split(',').map((p) => wordsIn(p).join(' ')).filter(Boolean)
// Word by word: `nameWords` reads the first 1000 characters of a text only.
const words = (text: string): string[] => text.split(/\s+/).flatMap(wordsIn)

export const FOODS: WordSet = lazySet(() => phrases(`
  artichoke, arugula, asparagus, aubergine, avocado, bamboo shoot, bean, bean sprout, beet, beetroot, bell pepper, bok choy, pak choi, broccoli, broccolini,
  brussels sprout, sprout, cabbage, capsicum, carrot, cassava, cauliflower, celeriac, celery, chard, chayote, chicory, chili, collard, collard green, corn, sweetcorn, courgette,
  cress, cucumber, daikon, eggplant, endive, escarole, fennel, garlic, ginger, green bean, green onion, horseradish, jalapeno, habanero, serrano, poblano, jicama, kale,
  kohlrabi, leek, lettuce, romaine, iceberg, mushroom, shiitake, cremini, portobello, okra, olive, kalamata, kalamata olive, onion, parsnip, pea, snow pea, sugar snap pea, pepper, pimento, plantain,
  potato, sweet potato, yam, pumpkin, radicchio, radish, rutabaga, scallion, seaweed, nori, kelp, kombu, wakame, shallot, spinach, squash, butternut, butternut squash, acorn squash,
  spaghetti squash, tomato, tomatillo, turnip, water chestnut, watercress, zucchini, rhubarb, jackfruit, heart of palm, sauerkraut, caper, pickle, gherkin,
  buttercup squash, crabapple, crab apple, apple, applesauce, apricot, banana, blackberry, blueberry, berry, cantaloupe, cherry, clementine, coconut, cranberry, currant, date, fig, grape, grapefruit, guava, honeydew, kiwi, kumquat,
  lemon, lime, lychee, mandarin, mango, melon, nectarine, orange, papaya, passion fruit, peach, pear, persimmon, pineapple, plum, pomegranate, prune, raisin, raspberry, strawberry,
  tangerine, watermelon, beefsteak tomato,
  basil, bay leaf, chive, cilantro, coriander, dill, lemongrass, marjoram, mint, oregano, parsley, rosemary, sage, tarragon, thyme, chervil, allspice, anise, star anise,
  annatto, caraway, cardamom, cayenne, celery seed, cinnamon, ground clove, whole clove, cumin, fennel seed, fenugreek, juniper, mace, mustard, mustard seed, nutmeg, paprika, peppercorn, poppy seed,
  red pepper flake, pepper flake, saffron, sumac, turmeric, vanilla, vanilla extract, vanilla bean, black pepper, white pepper, salt,
  rice, brown rice, wild rice, jasmine rice, basmati, arborio, quinoa, millet, sorghum, amaranth, buckwheat, teff, oat, oatmeal, barley, bulgur, farro, couscous, polenta, grits, cornmeal, hominy, masa,
  masa harina, wheat, flour, semolina, cornstarch, cornflour, arrowroot, tapioca, starch, potato starch, bran, wheat germ,
  bread, baguette, bun, bagel, pita, naan, tortilla, brioche, sourdough, pasta, noodle, spaghetti, penne, macaroni, linguine, fettuccine, rigatoni, fusilli, orzo, vermicelli, ramen, udon, soba, gnocchi, ravioli,
  tortellini, rice paper, rice noodle, zucchini noodle, corn tortilla, panko, crouton, cracker, pretzel, puff pastry, phyllo, popcorn,
  lentil, chickpea, garbanzo, black bean, kidney bean, pinto bean, navy bean, cannellini, lima bean, fava, butter bean, split pea, edamame, tofu, tempeh, seitan, soybean, soy milk, soymilk,
  almond, almond milk, almondmilk, almond flour, cashew, walnut, pecan, pistachio, hazelnut, macadamia, pine nut, brazil nut, chestnut, peanut, peanut butter, almond butter, peanut oil, sesame seed, sesame oil, sesame, tahini,
  sunflower seed, pumpkin seed, pepita, chia, chia seed, flax, flaxseed, flax seed, hemp seed, hemp heart, coconut milk, coconut cream, coconut oil, coconut flour, coconut water, oat milk, oatmilk, rice milk, psyllium, psyllium husk,
  beef, steak, sirloin, brisket, ribeye, chuck roast, short rib, veal, lamb, pork, pork chop, pork shoulder, pork loin, ham, bacon, pancetta, prosciutto, turkey, chicken, duck, goose, venison, bison, rabbit, liver,
  fish, salmon, tuna, cod, tilapia, halibut, trout, mackerel, haddock, sardine, anchovy, bass, snapper, catfish, mahi mahi, sole, flounder,
  shrimp, prawn, crab, lobster, scallop, mussel, clam, oyster, squid, calamari, octopus, seafood, shellfish,
  egg, egg white, egg yolk, yolk, milk, buttermilk, butter, ghee, cream, sour cream, creme fraiche, whipped cream, heavy cream, ice cream, whole milk, half and half, yogurt, cheese, cheddar, mozzarella, parmesan, feta, ricotta, gouda, gruyere, provolone, brie,
  mascarpone, cream cheese, cottage cheese, goat cheese, paneer, halloumi, monterey jack, pepper jack, swiss, whey, condensed milk, evaporated milk,
  sugar, brown sugar, powdered sugar, honey, maple syrup, syrup, molasses, agave, corn syrup, stevia, erythritol, monk fruit, cocoa, cacao, cocoa powder, cocoa butter, coffee, espresso, tea, matcha, gelatin, agar, pectin, yeast, nutritional yeast,
  baking powder, baking soda, cream of tartar, xanthan gum,
  oil, olive oil, vegetable oil, canola oil, avocado oil, sunflower oil, grapeseed oil, cooking spray, lard, shortening, margarine, tallow, vinegar, wine, beer, rum, brandy, vodka, bourbon, whiskey, sherry, mirin, sake, vermouth, tequila, cider,
  ginger ale, lemon juice, lime juice, orange juice, apple juice, juice, tomato paste
`))

/** Foods anybody has, and that hold nothing a diet or an allergen group is about. A step may use them unlisted: it is shown, not rejected. */
export const BASICS: WordSet = lazySet(() => phrases('salt, pepper, black pepper, white pepper, peppercorn'))

/** Mixtures from a shop, or kinds of food so wide that only the label tells. */
export const MIXED_PRODUCTS: WordSet = lazySet(() => phrases(`
  sauce, paste, stock, broth, bouillon, stock cube, bouillon cube, consomme, gravy, breadcrumb, bread crumb, panko, crouton, stuffing, stuffing mix, spice mix, spice blend, seasoning, seasoning mix, taco seasoning,
  italian seasoning, curry powder, garam masala, chili powder, five spice, old bay, cajun, jerk, ras el hanout, zaatar, dukkah, furikake, adobo, sazon, spice rub, chocolate, chocolate chip, cocoa mix, sausage, chorizo, hot dog, frankfurter, salami,
  pepperoni, deli meat, lunch meat, meatball, burger, burger patty, nugget, fish stick, surimi, dressing, vinaigrette, marinade, mayonnaise, mayo, aioli, ketchup, mustard, hot sauce, salsa, guacamole, hummus, pesto, tapenade, relish, chutney, jam, jelly, marmalade,
  sriracha, sambal, harissa, gochujang, miso, doenjang, curry paste, tamarind paste, kimchi, dashi, worcestershire, worcestershire sauce, soy sauce, tamari, coconut aminos, liquid aminos, fish sauce, oyster sauce, hoisin, teriyaki, ponzu,
  satay, mole, alfredo, marinara, enchilada sauce, tikka masala, soup, soup mix, canned soup, chip, potato crisp, tortilla chip, granola, granola bar, cereal, muesli, trail mix, nut, mixed nut, seed mix, tortilla wrap, pizza dough, pie crust, pie shell, cake mix, pancake mix, biscuit mix, cookie, biscuit,
  pastry, dough, falafel, dumpling, wonton wrapper, egg roll wrapper, spring roll wrapper, taco shell, ice cream, sorbet, whipped topping, pudding, pudding mix, custard powder, candy, sprinkle, caramel, marshmallow, toffee, fudge, nutella,
  bread, baguette, bun, bagel, pita, naan, tortilla, brioche, sourdough, ciabatta, cracker, pretzel, noodle, gnocchi, ravioli, tortellini, puff pastry, phyllo, margarine, popcorn,
  fried onion, crispy onion, crispy shallot, french fry, hash brown, tater tot, onion ring,
  protein powder, creamer, vegan cheese, vegan butter, vegan mayo, vegan sausage, veggie burger, plant based milk, imitation crab, egg replacer, egg substitute, meat substitute, bacon bit, liqueur, food coloring, flavoring, smoothie mix, drink mix, energy bar, wasabi, truffle oil
`))

/** Finished dishes. One that a step serves, and that neither the title nor the list names, is shown to the person. */
export const DISHES: WordSet = lazySet(() => phrases(`
  soup, stew, salad, sandwich, taco, burrito, quesadilla, enchilada, fajita, curry, chili, casserole, stir fry, pilaf, risotto, paella, omelette, omelet, frittata, fritter, meatloaf, burger, kebab, pizza, pie, tart, quiche, cake, cupcake, muffin, pancake, waffle, crepe, cookie, brownie, scone, biscuit, dumpling, pudding, custard, mousse,
  crumble, cobbler, smoothie, slaw, coleslaw, wrap, slider, gravy, sauce, dressing, vinaigrette, marinade, roux, broth, stock, ragout, goulash, gumbo, jambalaya, stroganoff, parfait, porridge, congee, chowder, bisque, gazpacho, minestrone, ratatouille, lasagna, salsa, guacamole, pesto, hummus, tabbouleh, bruschetta, toast, dip
`))

/** Parts, shapes and kinds of food: "form four patties", "add the vegetables". Known words that name no product. */
export const PARTS: WordSet = lazySet(() => phrases(`
  bake, skillet, scramble, hash, patty, meatball, skewer, bowl, bar, loaf, roll, crisp, shake, spread, glaze, filling, topping, frosting, icing, batter, dough, crust, mash, puree, medley, dish, meal, dinner, lunch, breakfast, brunch, snack, supper, dessert, side,
  vegetable, veggie, veg, fruit, herb, spice, meat, protein, poultry, green, grain, legume, seed, nut, seasoning, aromatic, dairy, citrus, liquid, ingredient, mixture, food
`))

/** Words that tell apart two products with the same name. "The whole milk" is not "the oat milk" of the list. */
export const QUALIFIERS: WordSet = lazySet(() => words(`
  whole skim skimmed semi low reduced fat free nonfat lowfat full heavy double single light sour sweet unsweetened sweetened salted unsalted plain regular real natural organic white dark milk black red green yellow brown blue purple orange pink golden
  all purpose self rising strong instant quick rapid smoked dried canned tinned jarred bottled frozen ground wild ripe unripe raw virgin light sodium vegan vegetarian plant based dairy gluten nut egg soy meat meatless eggless lean
  greek italian french mexican thai indian japanese korean chinese spanish moroccan mediterranean asian american english scottish turkish lebanese vietnamese cajun creole southern hungarian swiss danish belgian canadian
  roma cherry plum baby mini kosher sea table flaky himalayan yukon gold russet fingerling granny smith fuji gala honeycrisp hass navel persian vidalia napa savoy lacinato tuscan genoa thai
  long short medium grain seven multigrain wholemeal wholewheat stone steel cut rolled old fashioned pearl pearled bone boneless skinless skin thigh breast drumstick wing tenderloin fillet loin shoulder shank rump chop rib cutlet
  powder pulled shredded spiced sun
  sharp mature aged desiccated crystallized candied pickled fermented mince
`))

/** Kitchen things whose name holds a food ("muffin tin"), and sizes and looks ("walnut-sized", "honey-colored"). */
export const NOT_FOOD_PHRASES: Iterable<readonly string[]> = lazyList(() => phrases(`
  muffin tin, muffin pan, muffin cup, muffin liner, muffin tray, cupcake liner, cupcake case, cake pan, cake tin, cake stand, cookie sheet, cookie cutter, cookie scoop, pizza stone, pizza cutter, pizza wheel, pizza peel, pie dish, pie plate, pie pan, pie tin, pie weight, tart pan, tart tin, loaf pan, loaf tin, bread knife, bread machine, bread pan, bread maker,
  waffle iron, waffle maker, crepe pan, pancake turner, rice cooker, garlic press, potato masher, potato ricer, egg timer, egg slicer, butter knife, butter dish, salad bowl, salad spinner, soup pot, soup bowl, soup ladle, soup spoon, fish spatula, fish kettle, lemon squeezer, lemon juicer, pepper mill, salt shaker, pasta machine, pasta pot, noodle maker, pastry brush, pastry cutter, pastry blender, pastry bag, dough hook, dough scraper, nut milk bag, wine glass, beer mug, coffee mug, coffee grinder, coffee cup, tea towel, tea strainer, tea cup, meat mallet, meat tenderizer, meat grinder, apple corer, cherry pitter, sauce pan, stock pot, roll out, rolling pin, spice grinder,
  against the grain, pea size, pea sized, walnut size, walnut sized, egg size, egg sized, golf ball size, honey colored, honey coloured, caramel colored, biscuit cutter, egg shape, egg shaped
`).map((p) => p.split(' ')))

/** Parts and kinds that no allergy or diet of the app is about, or that say nothing about what is in them. They stay silent. */
export const SILENT_PARTS: WordSet = lazySet(() => phrases(
  'bake, skillet, bowl, medley, dish, meal, dinner, lunch, breakfast, brunch, snack, supper, dessert, side, vegetable, veggie, veg, fruit, herb, green, aromatic, citrus, liquid, ingredient, mixture, food',
))

/** Parts and kinds that are bought ready made or that say too little: as an ingredient, only the label or the person knows what they are. */
export const VAGUE_PARTS: WordSet = lazySet(() => phrases('patty, meatball, skewer, bar, loaf, roll, crisp, shake, spread, glaze, filling, topping, frosting, icing, batter, dough, crust, medley, meat, protein, dairy, seed, nut, seasoning'))

/** A food in one of these shapes is a product: "fish fingers", "cheese puffs". */
export const PRODUCT_SHAPES: WordSet = lazySet(() => phrases('finger, ball, puff, ring, stick, bite, pop, pocket'))

/** Said in front of a food, these name an imitation of it: "vegan parmesan" can be cashews, "meatless mince" soy or wheat. */
export const IMITATIONS: WordSet = lazySet(() => words('vegan vegetarian veggie plant meatless eggless dairyless mock faux imitation'))

/** Foods that often hold something their name does not say, with the group. They are shown to a family that leaves the group out. */
export const OFTEN_HOLDS: WordMap<readonly string[]> = lazyMap(() =>
  Object.entries({
    'vegetable oil': ['soy'], 'cooking spray': ['soy'], shortening: ['soy'], margarine: ['soy', 'dairy'],
    'fresh pasta': ['egg'], 'fresh fettuccine': ['egg'], 'fresh tagliatelle': ['egg'], 'fresh lasagna': ['egg'], 'fresh pappardelle': ['egg'], noodle: ['egg'], fettuccine: ['egg'], tagliatelle: ['egg'], pappardelle: ['egg'], ravioli: ['egg'],
    tortellini: ['egg'], gnocchi: ['egg'], pasta: ['egg'], lasagna: ['egg'], ramen: ['soy', 'egg', 'sesame'], tempeh: ['gluten', 'sesame'], 'mashed potato': ['dairy'], 'fermented black bean': ['soy'], 'refried bean': ['meat'], gelatin: ['fish'], 'vanilla extract': ['alcohol'], cider: ['alcohol'],
    'dark chocolate': ['dairy'], couscous: ['gluten'], oat: ['gluten'], oatmeal: ['gluten'],
    // Coconut is no tree nut in the planner, but some families with a nut allergy avoid it. A butternut is mostly the squash, and also a kind of walnut.
    coconut: ['tree nut'], 'coconut milk': ['tree nut'], 'coconut cream': ['tree nut'], 'coconut oil': ['tree nut'], 'coconut flour': ['tree nut'], 'coconut water': ['tree nut'], butternut: ['tree nut'],
  }).map(([name, groups]): [string, readonly string[]] => [wordsIn(name).join(' '), groups]),
)

/** Words that describe a taste with the name of a food. They are known only when that food, or a kind of it, is in the list. */
export const TASTES: Readonly<Record<string, string>> = { buttery: 'butter', nutty: 'nut', cheesy: 'cheese', eggy: 'egg', milky: 'milk', meaty: 'meat', gingery: 'ginger', cinnamony: 'cinnamon', citrusy: 'citrus', honeyed: 'honey', herbed: 'herb' }

/** Actions that share their name with a food or a dish. They are actions only where a verb can stand (see `recipe-prose.ts`). */
export const ACTION_WORDS: WordSet = lazySet(() => words('toast roll crumble mince cream batter bread crust stuffing perch skate pike char sprinkle dip wrap seed'))
/** Those of them that a recipe mostly means as an action. */
export const MOSTLY_ACTIONS: WordSet = lazySet(() => words('toast roll crumble sprinkle dip wrap char seed'))

/** General names and the listed foods they can mean: "the cheese" is the cheddar, "the pasta" is the penne. */
export const GENERAL_NAMES: WordMap<ReadonlySet<string>> = lazyMap(() =>
  Object.entries({
    nut: 'almond, walnut, pecan, cashew, pistachio, hazelnut, macadamia, peanut, chestnut',
    seed: 'sesame, sunflower, pumpkin, pepita, poppy, chia, flax, hemp, cumin, fennel, mustard, caraway, coriander, celery',
    meat: 'beef, chicken, pork, lamb, turkey, veal, duck, steak, sausage, bacon, ham, venison, bison, brisket, sirloin, chuck, goat, mince',
    protein: 'beef, chicken, pork, lamb, turkey, steak, tofu, tempeh, shrimp, salmon, fish, bean, egg, chickpea', poultry: 'chicken, turkey, duck, goose',
    dairy: 'milk, butter, cream, cheese, yogurt',
    grain: 'rice, quinoa, barley, farro, bulgur, couscous, oat, millet, buckwheat, wheat, rye, spelt, sorghum, amaranth, teff, freekeh, polenta, corn, basmati, arborio, jasmine',
    legume: 'bean, lentil, chickpea, garbanzo, pea, edamame, peanut, soybean',
    cheese: 'cheddar, mozzarella, parmesan, feta, ricotta, gouda, gruyere, provolone, brie, mascarpone, paneer, halloumi, monterey, swiss, jack, pecorino, romano, manchego, cotija, queso, gorgonzola, havarti, fontina, asiago, colby',
    pasta: 'spaghetti, penne, macaroni, linguine, fettuccine, rigatoni, fusilli, orzo, vermicelli, ravioli, tortellini, rotini, ziti, farfalle, lasagna, noodle, pappardelle, tagliatelle, gnocchi, couscous, bucatini, cavatappi',
    noodle: 'spaghetti, ramen, udon, soba, vermicelli, pasta, linguine, fettuccine, lasagna, somen',
    beef: 'steak, sirloin, brisket, ribeye, chuck, flank, skirt',
    steak: 'sirloin, ribeye, flank, skirt, beef',
    pork: 'ham, bacon, pancetta, prosciutto, sausage',
    fish: 'salmon, tuna, cod, tilapia, halibut, trout, mackerel, haddock, sardine, anchovy, bass, snapper, catfish, sole, flounder, mahi',
    salmon: 'fish',
    shrimp: 'prawn', prawn: 'shrimp',
    seafood: 'shrimp, prawn, crab, lobster, scallop, mussel, clam, squid, fish, salmon, cod',
    shellfish: 'shrimp, prawn, crab, lobster, scallop, mussel, clam',
    bean: 'chickpea, garbanzo, cannellini, edamame, lentil, fava',
    chickpea: 'garbanzo', garbanzo: 'chickpea',
    onion: 'shallot, scallion, leek', scallion: 'onion', shallot: 'onion',
    pepper: 'jalapeno, poblano, serrano, habanero, capsicum, chili, peppercorn',
    chili: 'jalapeno, poblano, serrano, habanero, pepper', jalapeno: 'pepper, chili',
    mushroom: 'shiitake, cremini, portobello',
    squash: 'zucchini, butternut, pumpkin, courgette', zucchini: 'courgette, squash', butternut: 'squash',
    lettuce: 'romaine, iceberg, arugula', cabbage: 'bok, coleslaw, slaw', berry: 'blueberry, strawberry, raspberry, blackberry, cranberry',
    potato: 'yam', rice: 'basmati, arborio, jasmine', bread: 'baguette, sourdough, bun, pita, naan, toast, loaf, brioche, ciabatta', bun: 'roll, bread',
    egg: 'yolk', yolk: 'egg', yogurt: 'yoghurt', cream: 'creme', oil: 'evoo, spray, olive',
    sugar: 'sweetener', syrup: 'maple, agave', honey: 'syrup', wine: 'sherry, vermouth, marsala, mirin', cornstarch: 'cornflour, starch', starch: 'cornstarch, arrowroot, tapioca, cornflour',
    oat: 'oatmeal, porridge', oatmeal: 'oat', cocoa: 'cacao', cacao: 'cocoa', cilantro: 'coriander', coriander: 'cilantro', broth: 'stock, bouillon', stock: 'broth, bouillon', flax: 'flaxseed', flaxseed: 'flax', juice: 'lemon, lime, orange, apple',
    seaweed: 'nori, kelp, kombu, wakame', coffee: 'espresso', espresso: 'coffee', chard: 'green', kale: 'green', polenta: 'cornmeal', cornmeal: 'polenta', corn: 'sweetcorn', beet: 'beetroot',
  }).map(([name, members]): [string, ReadonlySet<string>] => [singularizeWord(name), new Set(phrases(members).flatMap((p) => p.split(' ')))]),
)

/** What a recipe says beside its foods. Some of them can be a food after all: those are in EXPLAINED_BY too, and are read by their place. */
const EVERYDAY_WORDS = `
  a an the this that these those it its they them their there here you your we our i my he she one two three four five six seven eight nine ten eleven twelve dozen both each every any some all other another others rest remaining remainder more most less least few many much several enough half third quarter thirds quarters whole
  and or nor but if so then than as at by for from in into inside on onto of off out over under up down with within without to toward towards through throughout until till while when where which who whose what how why because since during before after between among around about across against along above below beneath beside behind near next per via plus also too very just only even still yet again already always never not no yes else instead rather either neither
  be is are was were been being am do does did done doing have has had having can could may might must should will would shall need needs want let lets make makes making made get gets getting got go goes going keep keeps keeping put puts putting take takes taking taken give gives giving given come comes coming use uses using used add adds adding added like likes love loves loved enjoy enjoys try tries feel see look looks looking
  absorb absorbed adjust adjusting allow allowing allows alternate arrange arranged arranging assemble assembled assembling avoid bake baked baking baste basting beat beaten beating begin begins bind blanch blanched blend blended blender blending blitz bloom boil boiled boiling bowl bowls braise braised braising break breaking bring bringing broil broiled broiler broiling brown browned browning browns brush brushed brushing bubble bubbles bubbling bubbly build burn burning caramelize caramelized caramelizing carefully carve
  center centre chill chilled chilling chop chopped chopping clean close coarse coarsely coat coated coating coats cold color colour colored coloured combine combined combining completely consistency continue continuing cook cooked cooker cooking cooks cool cooled cooling cools core cored cover covered covering crack cracked cracking crisp crisped crisping crispy crosswise crush crushed crushing cube cubed cubes cubing cup cups cut cuts cutting
  deep deglaze deglazing degree degrees deseed deseeded desired dice diced dicing diagonal dipped dipping directed direction directions discard discarded dissolve dissolved dissolves dissolving distribute divide divided dividing dollop dollops drain drained draining dredge dress dressed drizzle drizzled drizzling drop drops dry drying dust dusted dusting dutch easily easy edge edges emulsified enamel end ends equal even evenly excess
  fan film fine finely finish finished finishing first firm firmly fit flat flatten flattened flavor flavors flavour flavours flavorful fleck flip flipping fluff fluffy foil fold folded folding foam foamy foaming fork form formed forming forms fragrant freshly fry fried frying garnish garnished garnishing generous generously gentle gently glass glossy golden grate grated grater grating grease greased greasing griddle grill grilled grilling grind grinding
  hand handful handfuls hands handle heat heated heating heatproof heaping high hold hole hollow hot hour hours hull immediately inch inches increase incorporate incorporated indent individual insert inserted jar julienne julienned juicy knead kneaded kneading knife ladle ladled large larger last layer layered layering layers lay leave leaving left length lengthwise lid lift lightly line lined lining little log loose loosely loosen low lower lukewarm lump lumps lumpy
  marinate marinated marinating mash mashed mashing massage maximum measure medium melt melted melting melts microwave middle minced mincing minimum minute minutes mix mixed mixer mixes mixing moist moisten mold mould mortar move nestle nonstick non nicely number occasionally often once open opaque optional ovenproof oven overlap overlapping overnight overcook overmix
  pack packed package packages pan pans paper parchment part parts pat patted pestle peel peeled peeler peeling pierce pile pinch pinches pipe pit pitted place placed placing plastic plate plates platter platters plump point poach poached poaching pop portion portions possible pot pound pounded pour poured pouring preferred preheat preheated preheating prefer prep prepare prepared preparing press pressed pressing prevent prick pulse pulsing pull pureed push processor
  quartered quickly quick rack ramekin reach reaches ready reduce reduced reducing remove removed removing repeat repeating reserve reserved reserving rest resting return returning reverse rim rinse rinsed rinsing rise risen roast roasting roasted rolled rolling room rotate rough roughly round rounds rub rubbed running
  saute sauteed sauteing saucepan save scald scatter scattered scatter scoop scooped score scrape scraped scraping scraps seal sealed sear seared searing season seasoned second seconds section seeded separate separated separately serve served serves serving servings set sets setting shake shaking shallow shape shaped shaping sheet shell shelled shred shredded shredding side sides sieve sift sifted sifting simmer simmered simmering simple simply sink size sized sizzle sizzling skewers skillet skim skin slice sliced slices slicing slide slightly slit slow slowly small smaller smash smashed smooth smoothly
  snip soak soaked soaking soften softened softening softens soft spatula speed spiral spiralize splash split splitting spoon spooned spooning spoonful spoonfuls spot spray sprayed spraying spread spreading sprig sprinkled sprinkling squeeze squeezed squeezing stack stainless stand standing start starting starts steam steamed steamer steaming steep steeped stem stems stemmed step steps sticking sticky stick sticks still stir stirred stirring stop stove stovetop strain strained strainer straining strip strips stuff stuffed submerge suggest surface surrounding swirl swirled
  tablespoon tablespoons tbsp teaspoon teaspoons tsp tap taste tastes tasting tear tearing tender tenderize temperature test texture thaw thawed thick thicken thickened thickening thickens thickness thin thinly thoroughly tie tightly tilt time times tin tins tip tips together tong tongs tooth toothpick toothpicks top topped tops toss tossed tossing touch touching towel towels translucent transfer transferred transferring tray trays trim trimmed trimming truss tuck turn turned turning turns twice twist
  uncover uncovered undisturbed unroll upside unwrap vessel visible vigorously wait warm warmed warming warms wash washed water ice watery wedge wedges weigh well wet whip whipping whipped whisk whisked whisking wide wilt wilted wilting wilts wipe wire wok wooden work working wrapped wrapping yield zest zested zesting
  oz ounce ounces lb lbs pound pounds g gram grams kg kilogram ml milliliter milliliters l liter liters litre litres cl dl pint pints quart quarts gallon cm mm f c h hr hrs min mins sec secs x fahrenheit celsius can cans tin tins jar bottle bottles bag bags box boxes packet packets carton container bunch bunches head heads clove stalk stalks stick piece pieces slab block knob dash splash glug drizzle ear ears bulb bulbs leaf leaves floret florets kernel kernels rind pulp flesh juiced crumbled crumbs crumb pod pods string strings root roots segment segments strand strands
  amazing aromatic autumn balanced beautiful beginner best better big bite bites bold bright budget busy charred cheap cheerful child children chunk chunks chunky classic colorful comforting cozy crowd crunch crunchy day delicate delicious delightful different everyday evening extra family familiar fall fast favorite favourite festive fiery filling filled fills fresh freshness friendly fun good great guest guests heart hearty healthy holiday home homemade homestyle hint inspired kid kids kick lazy leftover lighter lively lovely mellow mild morning new nice night nights nourishing old packed perfect perfectly pleaser popular pretty quick refreshing rich rustic satisfying savory savoury scented simple smoky smoked special spring style summer sunday sunny super table tangy tasty tempting toasted toasting toasty topped traditional tropical ultimate velvety vibrant versatile warming week weeknight weekend wholesome winter wonderful year zesty zingy zippy monday tuesday wednesday thursday friday saturday
  approximately approx according accompaniment additional amount amounts base batch batches bottom cavity cutting board dish dishes everything finger fingers fragrance ingredients item list mixture mixtures note oiled portion preference recipe result scatter silicone skewer someone something square squares style thing things topping toppings variation way wish slotted spoon rack paddle attachment lever instant pressure release natural manual setting function airfryer air fryer multicooker countertop counter burner flame center dutch basket rubber thermometer tablespoonful ribbon ribbons matchstick matchsticks bitesize coin coins disc discs disk triangle triangles ball balls oval rectangle rectangular circle circular pocket creamy fruity peppery lemony garlicky herby caramelized salty sweetness bitterness acidity richness aroma aromas scorch scorching curdle curdling soggy sauced saucy tenderly undercooked browner brownish darkened wrinkled blistered blister flaky flake flakes flaking crackly crumbly feathery stiff peaks peak soupy bubblier puffed puffy puff springy spring clean clear cloudy runny jammy longer shorter ever pale picked halved halve halves refrigerate refrigerated refrigerating refrigerator fridge al dente twenty thirty forty fifty sixty fifteen ten grandma grandpa mom mum dad nonna quicker faster slower thinner thicker cleanup effort minimal bursting burst loaded packed drained
  approx roughly exact scrub scrubbed debone fillet filleted butterfly bash bruise bruised blot dab dunk dot fanned frothy froth gloss halfway hourglass infuse infused infusing involve knob lengthways lid loosened mandoline massage meanwhile mostly nestled nicely onto overcrowd crowd crowding batches pan partially partly plenty portioned pricked rested rested resting ribboned scorched season sealable zip zipper ziplock sealed shaken shimmer shimmering shimmers shiny skimmed slurry smother snug spaced spatchcock spritz straight stretch swap swapping sweat sweating tent tented tenting tuck unfold uniform warmth whizz wring wrung zigzag careful covering occasional finishing touch complete total roughly seconds sprigs stirred stirrer spoons bunches heaped heaping scant rounded level packed splashes splashing sizzles serving
  takeout takeaway immersion fuss pantry mess messy forget liner sided nearly evaporate evaporated evaporating snipped snip immersed attached attachment paddle spiralizer peeler zester grater microplane tong tongs skimmer sieve strainer colander funnel thermometer timer wax waxed kitchen towel towels twine
  assembly prep prepped preparation advance ahead schedule weekday weekdays weekend weekends month season seasonal seasons spring february march april june july august september october november december christmas thanksgiving easter halloween birthday party parties guest guests company gathering gatherings kid kids toddler toddlers adult adults parent parents teen school lunchbox lunchboxes picky eater eaters pleaser pleasers cook cooks chef chefs home homemade restaurant diner bistro cafe
  budget affordable frugal cheap economical inexpensive simple simply simplest effortless effortlessly satisfying filling hearty nourishing wholesome nutritious light lighter refreshing invigorating rich richly bright brightness brighten vibrant colourful fresh freshness fuller deeper deeply complex layered layers layer layering contrast punch punchy kick heat mellow mild mildly tang zing pop crackle snap smokiness sweetness saltiness tanginess creaminess tenderness crispness juiciness thickness
  comes coming came become becomes becoming happen happens turn turns turned turning appear appears appearing disappear disappears hiss hissing pops popping cling clings clinging absorb soaks holds holding stays stay staying falls fall falling apart stick sticks sticking stuck burn burns burned burning scorch scorching overcook overcooked undercook overmix overmixed overmixing disturb disturbing touching touch crowded flipped flips turning tossing tossed rotates rotated release releases released releasing dissolves lift lifts lifted lifting slide slides sliding lower lowers lowered lowering raise raises raised adjust adjusts tilt tilting swirl swirls swirled swirling drizzles drizzled drizzling dollop dolloped garnish garnished garnishing garnishes
  using used uses use without within along alongside beside besides around across above below between beneath underneath against next last final finally eventually soon sooner later already still yet once twice again instead otherwise however though although even especially particularly mainly entire entirely whole fully halfway rough approximately generous generously modest little few several enough plenty extra additional double triple half quarter third
  safe thanks thank perfect perfectly ideal ideally wonderful fantastic favorite favourite favorites favourites beloved popular traditional authentic modern contemporary twist spin version take riff inspired reminiscent nostalgic elegant impressive stunning gorgeous pretty rustic humble everyday special occasion occasions memorable irresistible addictive crave craving cravings craveable delight delights treat treats winner keeper staple staples standby lifesaver rotation repertoire
  toothpick skewered bamboo wooden metal glass ceramic enamel enameled iron cast carbon rimmed straight deep shallow wide narrow tall heavy bottomed ovenproof flameproof lidded squares square triangle triangles rectangle rectangles oval circle circles circular round rounds strip strips matchstick matchsticks batons cube cubes cubed crosswise lengthwise widthwise horizontally vertically diagonally evenly
  refried caster castor raising selfraising leftover bit bits everyone everybody anyone nobody whoever table tables plate platter eat eating eaten eats hungry savor savour sip sips tuck tucked wow yum yummy lots tons bunch load loads idea ideas option options choice choose chosen alternative alternatively substitute swap version versions type types kind kinds sort assorted various served serves crowds potluck picnic brunchy style inspired inspiration touch depth body finish aftertaste blend blends contrast contrasting balance balances balancing complement complements pair pairs pairing paired combination combo marries meets meet hug hugging glow glowing sunshine rainbow garden farmhouse country rural city street market kitchen stovetops oven ovens countertops boiled hard set wobble wobbly jiggle jiggly
  aside except outside comfort comforts pliable silky chewy chewiness satiny glassy crusty softer smoother creamier sweeter saltier spicier hotter colder warmer wider bigger biggest richer darker darken darkens deepen deepens crispier crunchier deveined destem destemmed hulled pith seam seams row rows cap caps closed closes opened opens opening
  back backs front fronts corner corners underside upright flatter parboil parboiled steams steamy stewed stewing smoking bakery store stores bought purchased available online supermarket grocery groceries shop shopping brand label labels labeled labelled read reading check checking checked people person friend friends neighbor neighbors husband wife champion hero star
  stars showstopper standout signature secret trick tricks magic trust promise portable packable handheld grab grabs prepares carving numbers whether therefore thus hence remain remains stands stood began brings brought call calls called capture captures carry carries celebrate celebration cooler crank cradle dance deserve deserves difference dive doubled
  doubles doubling dreamy easier easiest main mains ok okay suitable suits contain contains containing allergy allergies allergic allergen allergens coeliac coeliacs celiac celiacs intolerant intolerance react reacts freezer freeze freezes freezing airtight reheat reheats reheated reheating rewarm grinder mug january quantity quantities help helps elevate elevates elevated energizing enhance enhances enhanced feed feeds feeding fix fixed foolproof foundation fuel gem glisten glistening glistens guide happy happily heavenly hit hits honest incredible incredibly introduce irresistibly join joins know known knows learn letting luscious luxurious lush master mind miss mouthwatering
  needed needing nothing nearby order patience patient pay perfection pick picks picking piled piles piling play plays playful pleasant pulls quality realize refresh reliable remind reminds remember require required requires resulting results reward rewarding robust romantic same satisfy satisfies say says sense serious seriously share shared sharing shareable shine shines show shows shower
  sight skip skipping sleepy slip slips slipping snappy soothe soothing sophisticated speedy spots spotted stash steady stress stressful sturdy subtle subtly sure surprise surprising surprisingly switch think throw throws throwing tied ties true truly unbelievably unforgettable unlike unique usual usually watch watching welcome wonder worth yourself yourselves itself themselves himself
  braid braided caramelise caramelised caramelising crimp crimped crimping curled curling dent dimple dimples drape draped draping drip drips dripped emulsify emulsifies emulsifying emulsion enclose enclosed encase encased gather gathered glide gutted hang hanging invert inverted inverting leak leaking leaks loop maintain maintaining manageable mark marks marked mound mounds mounded
  mounding moisture moistened notch opposite parallel pause peek pinched pinching pinwheel pinwheels plunge poked poking position positioned protect rake rearrange reaching refill reform remelt reshape ripple ripples scoot scrunch scrunched secure secured securing settle settles settled shield slash slashes slashed slather slathered slosh smear smeared smearing splatter spatter splattering squish stagger
  staggered support swish taut thread threads threaded tighten tightened tightening trace trickle twirl twirled unmold unmolded unmould unstick untouched vent vented venting wiggle wriggle breathe hug tuck nudge nestle scatters stirs whisks tops adds cooks tastes bakes turning blends simmers roasts
  centimeter centimeters centimetre centimetres millimeter millimeters millimetre millimetres kilo kilos percent mark tb tbs tsps tbsps tonight today tomorrow yesterday noon midnight lunchtime dinnertime mealtime mealtimes bedtime weeks days amber bronze bronzed pinkish reddish rosy ruby emerald jade ivory blackened blond blonde earthy woody grassy floral pungent bitter tartness umami briny
  warmly coolly neat neatly tidy orderly careful caution avoiding attention slippery sharpness opening openings halfway lengths widths wise size sizes thinnest thickest biggest smallest largest fewer fewest exactly precisely nearly barely hardly merely slightest somewhat rather fairly really absolutely definitely certainly probably maybe perhaps likely possibly
  bonus benefit benefits boost boosts bursts packs brings turns transforms transform transformed transforming transformation melds meld melding mingle mingling marry steal steals sing sings highlight highlights highlighted feature features featuring starring showcase showcases complements accompany accompanies accompanied alongside balanced round rounded 
  lifted tilted angled slant slanted bias diagonal crisscross crosshatch hatch hatched grid pattern circles spirals zigzags thickly sparse sparsely loosely compact compacted dense densely airy airier plush pillowy billowy cloudlike tenderest juiciest crispiest crunchiest creamiest silkiest smoothest fluffiest flakiest tastiest freshest simplest quickest
`

const MEATS = 'beef chicken pork lamb turkey veal duck goose steak sausage bacon ham venison bison brisket sirloin goat mince rabbit meat poultry'
const FISHES = 'fish salmon tuna cod tilapia halibut trout mackerel haddock sardine anchovy bass snapper catfish sole flounder mahi'
const SHELLED = 'shrimp prawn crab lobster scallop mussel clam oyster squid'
const BAKING = 'flour oat oatmeal cornmeal meal dough mix pastry crust starch masa polenta semolina phyllo bran bread'
const BREADS = 'bread bun roll baguette loaf pita naan tortilla toast bagel ciabatta sourdough brioche flatbread muffin cracker'
const BROTHS = 'broth stock bouillon water tomato passata coconut wine milk cream soup'
const SAUCES = 'broth stock bouillon tomato passata ketchup cream milk yogurt mayonnaise mayo coconut wine vinegar mustard tahini honey syrup cheese soy tamari starch cornstarch flour lemon lime peanut sugar'
const CUT = 'cut cutting chop chopped slice sliced slicing thinly dice diced cube cubed tear torn break broken crumble crumbled halve halved quarter quartered shred shredded grate grated separate separated carve form formed shape shaped roll rolled divide divided mince minced trim shave shaved'

/** Before the bar: words of the ingredient list, one of which explains the name. After it: what a step (or a note in the list) does. */
const EXPLANATIONS = `
crumb: breadcrumb cracker graham cookie biscuit panko cornflake streusel ${BAKING} | crumble crumbled crush crushed toothpick tester resemble
shell: pasta taco egg pea edamame pistachio walnut pecan pastry dough crust flour ${SHELLED}
white: egg
open: ${SHELLED}
poach: egg ${FISHES} chicken pear apple peach plum
half: | cut halve halved half lengthwise
fillet: ${FISHES} ${MEATS}
sheet: pasta lasagna noodle nori seaweed pastry phyllo dough paper flour | baking parchment pan tray foil paper
slice: | slice sliced slicing cut cutting carve carved thinly
stick: cinnamon butter lemongrass | cut skewer
knob: butter ginger
strip, wedge, cube, chunk, piece, round, ribbon, matchstick, coin, segment, square, triangle, disc, disk, ball, portion, slab, block, spear, bite, finger: | ${CUT}
flake: coconut chili pepper oat almond ${FISHES} | flake flaked flaky
kernel: corn popcorn sweetcorn | cob
strand: pasta noodle spaghetti linguine saffron squash
bit: bacon | browned scrape stuck
packet: yeast ramen | foil parchment fold
tail: ${SHELLED}
skin: ${MEATS} ${FISHES} potato tomato pepper garlic squash peach eggplant ginger chickpea hazelnut almond lemon orange mango avocado beet cucumber apple
bone: ${MEATS} ${FISHES} | bone
fat: ${MEATS}
thigh, breast, drumstick, wing: chicken turkey duck poultry
tenderloin, loin, shoulder, shank, rump, chop, rib, cutlet: celery ${MEATS}
juice: lemon lime orange tomato apple grapefruit cranberry pineapple berry strawberry cherry ${MEATS} ${FISHES} | squeeze squeezed
fry: potato
roast: ${MEATS} cauliflower
mash: potato cauliflower pea bean avocado banana squash
crisp: potato oat flour kale tortilla
shake: milk yogurt cream banana
scramble: egg tofu
hash: potato
crack: egg pepper peppercorn cardamom coconut nut walnut ice ${SHELLED} | door lid window oven
dredge: flour starch cornstarch crumb breadcrumb panko cornmeal meal sugar cocoa parmesan
knead: ${BAKING} yeast
sunny side, over easy, soft boil, hard boil, egg white, egg yolk, yolk: egg
toasted oil: sesame
patty, meatball: ${MEATS} ${FISHES} bean lentil chickpea mushroom tofu ${SHELLED}
burger, slider, hamburger: beef turkey chicken bean lentil mushroom patty
meatloaf: beef turkey pork chicken lentil
skewer, kebab: ${MEATS} ${FISHES} ${SHELLED} tofu halloumi pepper zucchini mushroom vegetable
loaf: flour dough beef pork turkey lentil
roll, bun, bread, flatbread, breadstick: flour dough yeast ${BREADS} cabbage paper
bar: flour oat oatmeal graham
batter, dough, crust, pastry: ${BAKING} potato cauliflower egg banana almond coconut chickpea rice nut pecan walnut
cake, cupcake, muffin, pancake, waffle, crepe, cookie, brownie, scone, biscuit, cracker, doughnut, donut: ${BAKING}
pie, tart, cobbler, crumble, galette, pot pie: ${BAKING} graham cracker potato
pizza: dough crust flour tortilla naan pita bread base cauliflower
sandwich, toast, bruschetta, crostini, panini: ${BREADS}
taco, burrito, quesadilla, enchilada, fajita, wrap: tortilla shell lettuce wrap
crouton, breadcrumb: bread
dumpling, wonton: wrapper flour dough bisquick
pasta, noodle: ${BAKING} zucchini squash
soup, stew, bisque, chowder, gumbo: ${BROTHS}
minestrone, gazpacho: tomato broth stock
curry: curry coconut masala turmeric cumin
chili: bean beef turkey cumin chili
casserole: noodle pasta rice potato cheese egg soup bean
stir fry: soy tamari amino sesame ginger rice noodle
pilaf, risotto, paella, jambalaya: rice arborio barley quinoa orzo farro
porridge, congee: oat rice quinoa millet
omelette, omelet, frittata, quiche, scrambled egg, custard: egg
fritter: flour starch cornmeal crumb breadcrumb egg
salad, slaw, coleslaw: lettuce romaine arugula spinach kale cabbage slaw cucumber tomato bean chickpea quinoa pasta vinegar lemon lime mayonnaise yogurt dressing
pudding, mousse, parfait: milk cream egg cornstarch chia chocolate coconut gelatin yogurt avocado
smoothie, shake, milkshake: milk yogurt juice water banana coconut
goulash, ragout, stroganoff: beef pork mushroom paprika
ratatouille: eggplant aubergine zucchini
lasagna: lasagna noodle pasta zucchini
broth, stock, gravy: broth stock bouillon bone dripping
roux: flour
sauce: ${SAUCES}
dressing, vinaigrette, marinade, dip: vinegar lemon lime mayonnaise mayo yogurt buttermilk mustard soy tamari tahini cream avocado bean chickpea cheese wine
glaze, syrup: sugar honey syrup maple agave jam soy vinegar mustard molasses
frosting, icing: sugar cream butter
filling, topping: | whisk mix combine mash blend
blend, mix: spice | whisk combine blend
spread: cheese mayonnaise mayo yogurt avocado butter cream bean chickpea hummus jam
coating: flour starch cornstarch crumb breadcrumb panko cornmeal
puree, paste: | puree blend mash process grind mortar crush
salsa: tomato tomatillo mango pineapple corn
guacamole: avocado
pesto: basil parsley cilantro
hummus: chickpea
tabbouleh: bulgur quinoa parsley cauliflower
spice, seasoning: spice seasoning herb cumin paprika oregano thyme cinnamon chili coriander turmeric basil rosemary cayenne nutmeg ginger allspice clove cardamom masala curry
meat: ${MEATS}
protein: ${MEATS} ${FISHES} ${SHELLED} tofu tempeh bean lentil chickpea egg seitan
candy, caramel: sugar
`

interface Explanation {
  /** Words of the ingredient list that explain the name. */
  listed: ReadonlySet<string>
  /** What a step does that explains it: the slices of a recipe that slices something. As written, not singular. */
  done: ReadonlySet<string>
}

export const EXPLAINED_BY: WordMap<Explanation> = lazyMap(() =>
  EXPLANATIONS.trim().split('\n').flatMap((line) => {
    const [names, by] = line.split(':')
    const [listed, done] = by.split('|')
    const explanation: Explanation = { listed: new Set(words(listed)), done: new Set((done ?? '').split(' ').filter(Boolean)) }
    return phrases(names).map((name) => [name, explanation] as const)
  }),
)

/** Everything else a recipe says. Never a food by its own name. */
export const KITCHEN_WORDS: WordSet = lazySet(() => words(EVERYDAY_WORDS))

/**
 * The kitchen words that are harmless when they stand as a thing: "in the pan", "for the rest". Any other one can
 * be a food there that nobody named: "melt the crunchy spread", "cover with the shredded blend", "add a knob". So
 * those are shown, unless the ingredient list explains them. This is a list of tools, places, times, sizes and
 * people, and never of something that is eaten.
 */
export const KITCHEN_THINGS: WordSet = lazySet(() => words(`
  pan pot skillet saucepan wok griddle grill oven broiler stove stovetop burner flame microwave fryer cooker multicooker airfryer processor blender mixer grinder grater zester peeler microplane spiralizer mandoline sieve colander strainer
  funnel knife fork spoon tablespoon teaspoon ladle spatula skimmer whisk tong paddle brush board tray rack ramekin dish plate platter bowl cup mug glass lid foil paper parchment film towel twine toothpick thermometer timer basket mold
  mould liner vessel mortar pestle press rim attachment function setting steamer stirrer sheet skewer tent
  top bottom side edge center centre middle end surface inside outside cavity room counter countertop table kitchen fridge refrigerator pantry garden market street city country farmhouse home restaurant bistro cafe diner school lunchbox
  hole line layer point tip slit fold indent pocket pile batch rest remainder
  time minute hour day night week weekend weeknight weekday evening morning month year season spring summer autumn fall winter holiday birthday party picnic potluck company gathering occasion start finish schedule advance
  monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december christmas thanksgiving easter halloween
  heat temperature speed degree inch cm mm size length thickness amount quantity number level boil simmer bubble steam hiss sizzle texture consistency color colour flavor flavour aroma taste fragrance richness
  acidity sweetness warmth tang zing kick depth body balance contrast touch hint twist spin version variation riff way style idea option choice note recipe result step direction list fuss mess effort cleanup budget crowd family guest
  kid child children adult parent toddler teen eater cook chef grandma grandpa mom mum dad nonna everyone everybody anyone someone staple winner keeper standby pleaser hug delight inspiration repertoire rotation
  hand skin stem leaf flesh rind turn stir toss try look wait work use ingredient mixture water ice combination combo sunshine rainbow glow place total ounce pound gram shape sort type kind lot ton load help
  back front corner underside seam row cap grid pattern mound ripple loop notch thread store shop supermarket bakery grocery brand label people person friend neighbor husband wife champion hero star trick secret magic promise surprise bonus benefit
  allergy allergen coeliac celiac intolerance
  noon midnight today tonight tomorrow yesterday mealtime lunchtime dinnertime bedtime
`))
/** Describing words that end a sentence by themselves: "over low", "pat dry", "the other". Before another word they describe it ("the dry mix"). */
export const KITCHEN_ENDS: WordSet = lazySet(() => words('section half quarter third whole remaining other another last first second next one two three four five six seven eight nine ten twelve dozen more most less low medium high maximum minimum favorite favourite classic silicone wire rubber bamboo metal iron cast plastic full clean wet dry well minimal al dente else already'))

/** A thing that food is bought in. "Add the packet" adds what is in it, "shake the bag" does not. */
export const CONTAINERS: WordSet = lazySet(() => words('jar bottle bag box container carton can tin packet pack package'))

/** Words of a title that say what a dish is made of, although a step means nothing by them ("bring to a boil"), and the listed foods that explain them. */
export const TITLE_WORDS: WordMap<ReadonlySet<string>> = lazyMap(() => Object.entries({
  boil: `${SHELLED} sausage potato`, seeded: 'seed sesame poppy sunflower pumpkin flax chia', loaded: 'cheese cheddar bacon cream',
}).map(([name, by]): [string, ReadonlySet<string>] => [name, new Set(words(by))]))
