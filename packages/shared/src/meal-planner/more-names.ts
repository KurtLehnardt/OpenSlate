/**
 * More names for the allergen groups of `ALLERGEN_ALIASES`: kinds, brands and dishes that do not say what
 * they are, and the word on foreign packages. They are kept apart from the first lists, because many of
 * them mean something else beside certain words: "leche" is milk and "leche de coco" is not.
 *
 * An exception here takes back a name of this file only. It can never allow a food that one of the first
 * lists names, so a new exception cannot weaken the planner (`findExcluded` in `analyze.ts`, tested in
 * `more-names.test.ts`).
 *
 * The planner asks for every name here about the family's own recipes. A name that is often something
 * else does not belong here: "hickory" is mostly the smoke of a barbecue and "koji" is mostly rice.
 */
export interface MoreNames {
  names: readonly string[]
  /** Words that hold one of the names and are something else. */
  except: readonly string[]
}

const each = (first: readonly string[], second: readonly string[]): string[] => first.flatMap((a) => second.map((b) => `${a} ${b}`))

/** Plants that a drink is made of, in the languages of the names below. */
const PLANT_MILKS = ['de coco', 'de almendra', 'de almendras', 'de soja', 'de soya', 'de avena', 'de arroz', 'de amendoa', 'de amendoas', 'de aveia', 'de cajou', 'de castanha', 'de riz', 'de noisette', 'd amande', 'damande', 'd avoine', 'davoine']
const NOT_WHEAT = [
  'de maiz', 'de arroz', 'de coco', 'de almendra', 'de almendras', 'de garbanzo', 'de garbanzos', 'de yuca', 'de tapioca', 'de quinoa', 'de papa', 'de platano', 'de amaranto', 'de sorgo', 'de mijo', 'de soja', 'de lenteja', 'de lentejas',
  'de trigo sarraceno', 'pan', 'p a n',
]
const PAS_DE_BLE = [
  'de riz', 'de sarrasin', 'de mais', 'de coco', 'de pois chiche', 'de pois chiches', 'de chataigne', 'de manioc', 'de quinoa', 'de millet', 'de sorgho', 'de lentille', 'de lentilles', 'de soja', 'd amande', 'damande',
]
const PLANT_COFFEE = ['oat', 'oat milk', 'oatmilk', 'soy', 'soya', 'soy milk', 'almond', 'almond milk', 'almondmilk', 'coconut milk', 'rice milk', 'hemp', 'hemp milk', 'cashew milk', 'pea milk', 'macadamia milk', 'flax milk', 'hazelnut milk', 'plant milk', 'plant based', 'nondairy']

export const MORE_NAMES: Readonly<Record<string, MoreNames>> = Object.freeze({
  peanut: {
    names: ['monkey nut', 'beer nut', 'skippy', 'jif', 'nutrageous', 'maafe', 'mafe', 'dan dan', 'cacahuete', 'cacahuate', 'cacahouete', 'erdnuss', 'amendoim', 'arachide'],
    except: ['jif lemon'],
  },
  sesame: {
    names: ['baba ganoush', 'baba ghanoush', 'baganoush', 'furikake', 'everything bagel', 'gomashio', 'togarashi', 'shichimi', 'dukkah', 'duqqa', 'benniseed', 'sesamo', 'ajonjoli', 'tarator'],
    except: [],
  },
  dairy: {
    names: [
      // "Half & half" without its sign.
      'half half', 'half n half',
      'latte', 'cappuccino', 'quesadilla', 'quesillo', 'ayran', 'kashk', 'bocconcini', 'stracciatella', 'saganaki', 'kasseri', 'limburger', 'reggiano', 'babybel',
      'tres leches', 'creme brulee', 'creme anglaise', 'creme caramel', 'toffee', 'nutella', 'mac and cheese',
      'leche', 'lait', 'milch', 'leite', 'mantequilla', 'manteiga', 'formaggio', 'queijo', 'kase', 'kaese', 'sahne', 'yaourt', 'joghurt',
    ],
    except: [
      ...each(PLANT_COFFEE, ['latte', 'cappuccino']), 'latte art', 'toffee apple', 'toffee flavoring', 'toffee flavouring', 'toffee extract',
      ...each(['leche', 'lait', 'leite', 'yaourt'], PLANT_MILKS), 'coconut leche', 'leche de tigre', 'kokos milch',
      ...each(['mantequilla', 'manteiga'], ['de mani', 'de cacahuate', 'de cacahuete', 'de amendoim', 'de almendra', 'de almendras', 'de coco', 'de cacao', 'de cacau', 'de karite']),
    ],
  },
  gluten: {
    names: [
      'fregola', 'breadstick', 'bruschetta', 'crostini', 'crostino', 'panade', 'schnitzel', 'katsu', 'fillo', 'wholemeal', 'wholewheat', 'trigo', 'weizen', 'mehl', 'harina', 'farine', 'brot', 'gerste', 'cebada', 'orge',
      'roggen', 'centeno', 'seigle', 'froment', 'dinkel',
    ],
    except: [
      'masa harina', 'harina masa', 'trigo sarraceno', 'wholemeal rice', 'bruschetta topping', 'bruschetta chicken', 'bruschetta mix', 'bruschetta sauce',
      ...each(['harina'], NOT_WHEAT), ...each(['farine'], PAS_DE_BLE), ...each(['reis', 'mais', 'kokos', 'mandel', 'buchweizen'], ['mehl']),
    ],
  },
  egg: {
    names: [
      'yolk', 'albumen', 'albumin', 'remoulade', 'tartar sauce', 'tartare sauce', 'thousand island', 'miracle whip', 'zabaglione', 'sabayon', 'advocaat', 'creme brulee', 'creme anglaise', 'creme caramel', 'flan', 'clafoutis',
      'shakshuka', 'tamagoyaki', 'tamago', 'huevo', 'oeuf', 'uovo', 'uova', 'eier',
    ],
    except: ['tofu shakshuka'],
  },
  shellfish: {
    names: [
      'cuttlefish', 'conch', 'whelk', 'geoduck', 'langostino', 'langostine', 'langouste', 'xo sauce', 'belacan', 'bagoong', 'crabmeat', 'crabstick', 'cioppino', 'bouillabaisse', 'gamba', 'camaron', 'crevette', 'garnele', 'gambero',
      'homard', 'langosta', 'moule', 'mejillon', 'muschel', 'almeja', 'vongole',
      // Neither crustaceans nor molluscs, but sold and cooked as one of them.
      'sea urchin', 'uni', 'sea cucumber',
      'snail', 'escargot', 'periwinkle', 'crawdad', 'barnacle', 'scungilli',
    ],
    except: ['uni student', 'conch shell pasta', 'conch pasta', 'cinnamon snail', 'snail roll', 'snail bread', 'snail bun', 'pastry snail', 'moule a cake', 'moule a tarte'],
  },
  'tree nut': {
    names: [
      'candlenut', 'kukui', 'pignolia', 'pinyon', 'marron', 'almondmilk', 'noix', 'nuez', 'nueces', 'nuss', 'nusse', 'walnuss', 'haselnuss', 'mandel', 'mandeln', 'almendra', 'amande', 'mandorla', 'avellana', 'noisette', 'nocciola',
      'anacardo', 'cajou', 'pistacho', 'pistache', 'pistacchio', 'marzapane',
    ],
    except: [
      // Nutmeg, coconut, scallops, a knob of butter and round cuts of meat.
      'noix de muscade', 'noix muscade', 'nuez moscada', 'muskat nuss', 'noix de coco', 'coco nuss', 'kokos nuss', 'noix de saint jacques', 'noix de st jacques', 'noix saint jacques', 'noix st jacques', 'noix de beurre', 'noix de veau',
      'noix de porc', 'noix de jambon', 'beurre noisette', 'noisette butter', 'noisette of', 'lamb noisette', 'pork noisette', 'venison noisette', 'pommes noisette', 'pomme noisette', 'noisette potato',
    ],
  },
  fish: {
    names: [
      'sole', 'flounder', 'mahi mahi', 'grouper', 'monkfish', 'whitefish', 'whiting', 'branzino', 'barramundi', 'walleye', 'turbot', 'plaice', 'sprat', 'kipper', 'lox', 'gravlax', 'hake', 'pollack', 'rockfish', 'tilefish', 'sturgeon',
      'smelt', 'unagi', 'hamachi', 'ikura', 'tobiko', 'masago', 'bottarga', 'katsuobushi', 'garum', 'colatura', 'nam pla', 'nuoc mam', 'patis', 'bouillabaisse', 'caesar dressing', 'bacalao', 'bacalhau', 'baccala', 'poisson',
      'pescado', 'pesce', 'fisch', 'lachs', 'pike', 'skate wing', 'arctic char', 'orange roughy', 'swai', 'basa', 'wahoo', 'escolar', 'lutefisk', 'taramasalata', 'john dory', 'rollmop', 'whitebait', 'bluefin', 'sashimi', 'bagna cauda',
      'nuoc cham', 'saumon', 'thon', 'atun', 'tonno', 'merluza', 'anchoa', 'anchois', 'acciuga', 'shark', 'isinglass',
    ],
    except: ['pike place', 'pike street', 'sole survivor', 'carrot lox', 'basa gede', 'tofu sashimi'],
  },
  soy: {
    names: [
      'soymilk', 'gochujang', 'doenjang', 'doubanjiang', 'ponzu', 'black bean sauce', 'kecap manis', 'inari', 'aburaage', 'atsuage', 'yakisoba', 'bulgogi', 'sukiyaki', 'tonkatsu sauce', 'textured vegetable protein', 'tvp', 'liquid amino',
      'soja',
    ],
    except: ['coconut liquid amino'],
  },
})

/** Meat in other languages, as dishes and foreign packages have it. For the vegetarian and vegan scans. */
export const MORE_MEAT: MoreNames = Object.freeze({
  names: ['carne', 'pollo', 'poulet', 'boeuf', 'cerdo', 'porc', 'jambon', 'schinken', 'tocino', 'birria'],
  except: ['sin carne', 'sin pollo', 'sans porc', 'ohne schinken', 'carne de soja', 'carne de soya', 'carne vegetal', 'carne vegana', 'carne vegetariana', 'jackfruit birria', 'mushroom birria'],
})

/** In front of a name of this file these say that it is a stand-in without the food: "vegan toffee", "vegetarian pollo". */
export const STAND_INS: Readonly<Record<'plants' | 'noMeat' | 'between', ReadonlySet<string>>> = Object.freeze({
  plants: new Set(['vegan']),
  noMeat: new Set(['vegan', 'vegetarian', 'veggie', 'meatless']),
  /** What may stand between such a word and the name of a food in `KINDS_OF`: "turkey Italian sausage", "chicken apple sausage". */
  between: new Set(['italian', 'smoked', 'breakfast', 'apple', 'sweet', 'hot', 'spicy', 'mild', 'lean', 'cured', 'uncured', 'style', 'deli', 'polish', 'summer', 'andouille', 'kielbasa', 'chorizo', 'ground', 'cooked', 'raw', 'maple', 'hickory', 'reduced', 'sodium', 'fat', 'low']),
})

/**
 * Foods that are no allergen group and that a recipe often names by a kind only: bacon is pork, and a
 * family that leaves out pork must not have to list the hams. As with the groups, an exception takes back
 * a name of this table only, never the food itself: "1 lb pork" is left out whatever stands beside it.
 *
 * Only a food that is this food in nearly every recipe belongs here. Gelatin is mostly from pigs and does
 * not say so, and a family without pork that wants it left out has the diets halal and kosher for it.
 */
export interface FoodKinds extends MoreNames {
  /** In front of a name these say that it is made of something else: "turkey bacon". */
  notAfter?: ReadonlySet<string>
}

const NO_MEAT = ['vegan', 'vegetarian', 'veggie', 'meatless', 'plant', 'based', 'impossible', 'beyond', 'mock', 'faux', 'tofu', 'tempeh', 'seitan', 'soy', 'soya', 'mushroom', 'shiitake', 'portobello', 'jackfruit', 'coconut', 'carrot', 'eggplant', 'cauliflower', 'cabbage', 'lentil', 'bean', 'chickpea']
const OTHER_MEAT = ['turkey', 'chicken', 'duck', 'goose', 'lamb', 'venison', 'elk', 'bison', 'ostrich', 'salmon', 'tuna', 'trout', 'halibut', 'swordfish', 'fish', 'shrimp']

/** Pork by its cuts and products. `dietary.ts` has them for halal and kosher too. */
export const PORK_MEATS: readonly string[] = [
  'bacon', 'ham', 'lard', 'prosciutto', 'pancetta', 'pepperoni', 'salami', 'chorizo', 'guanciale', 'capicola', 'capocollo',
  'coppa', 'soppressata', 'nduja', 'jamon', 'speck', 'carnitas', 'lardon', 'lardo', 'chicharron', 'chicharrones', 'sausage', 'kielbasa', 'bratwurst',
  'andouille', 'mortadella', 'bologna', 'baloney', 'hot dog', 'hotdog', 'frankfurter', 'wiener', 'liverwurst', 'wurst', 'sobrasada', 'lap cheong', 'boudin',
  'linguica', 'longaniza', 'saucisson', 'salumi', 'fatback', 'trotter', 'pig', 'hog', 'spam',
  'gammon', 'cerdo', 'porc', 'jambon', 'schinken', 'tocino',
]

export const KINDS_OF: Readonly<Record<string, FoodKinds>> = Object.freeze({
  pork: {
    names: [...PORK_MEATS, 'porchetta', 'char siu', 'spare rib', 'sparerib', 'baby back rib', 'tonkatsu', 'scrapple', 'culatello', 'morcilla', 'black pudding'],
    except: ['hot dog bun', 'hot dog roll', 'hotdog bun', 'tonkatsu sauce', 'char siu sauce', 'spam musubi mold', 'pig out'],
    notAfter: new Set([...NO_MEAT, ...OTHER_MEAT, 'beef', 'veal', 'halal', 'kosher']),
  },
  beef: {
    names: ['steak', 'sirloin', 'ribeye', 'rib eye', 'brisket', 'filet mignon', 'porterhouse', 't bone', 'new york strip', 'ground chuck', 'chuck roast', 'pot roast', 'rump roast', 'prime rib', 'tri tip', 'oxtail', 'pastrami', 'bresaola', 'hamburger', 'veal', 'boeuf'],
    except: ['steak sauce', 'steak seasoning', 'steak spice', 'steak rub', 'steak fry', 'steak knife', 'hamburger bun', 'hamburger roll', 'pork steak', 'ham steak', 'pork brisket', 'pork pot roast', 'pork sirloin'],
    notAfter: new Set([...NO_MEAT, ...OTHER_MEAT, 'pork', 'ham']),
  },
  corn: {
    names: ['cornstarch', 'cornflour', 'cornmeal', 'cornbread', 'cornflake', 'sweetcorn', 'popcorn', 'maize', 'maiz', 'maseca', 'masa', 'polenta', 'grits', 'hominy', 'posole', 'pozole', 'elote', 'esquite', 'tortilla chip', 'taco shell', 'tamale', 'arepa', 'pupusa', 'succotash'],
    except: ['popcorn shrimp', 'popcorn chicken', 'popcorn cauliflower', 'popcorn tofu', 'soft taco shell', 'flour taco shell'],
    notAfter: new Set(['cauliflower', 'cassava']),
  },
  celery: {
    names: ['celeriac', 'mirepoix', 'mire poix', 'sellerie', 'celeri', 'apio', 'old bay'],
    except: [],
  },
  cheese: {
    names: [
      'cheddar', 'mozzarella', 'parmesan', 'parmigiano', 'reggiano', 'pecorino', 'romano', 'feta', 'ricotta', 'gouda', 'gruyere', 'provolone', 'brie', 'mascarpone', 'paneer', 'halloumi', 'burrata', 'queso', 'asiago', 'gorgonzola',
      'camembert', 'stilton', 'emmental', 'manchego', 'monterey jack', 'pepper jack', 'colby', 'cotija', 'velveeta', 'havarti', 'fontina', 'muenster', 'jarlsberg', 'edam', 'taleggio', 'grana padano', 'neufchatel', 'boursin', 'roquefort',
      'chevre', 'mizithra', 'raclette', 'comte', 'bocconcini', 'quesillo', 'limburger', 'kasseri', 'formaggio', 'fromage', 'queijo',
    ],
    except: ['romano bean'],
    notAfter: new Set(['vegan', 'tofu', 'almond', 'cashew', 'plant', 'based']),
  },
  pasta: {
    names: [
      'spaghetti', 'penne', 'macaroni', 'linguine', 'fettuccine', 'rigatoni', 'lasagna', 'lasagne', 'ravioli', 'orzo', 'fusilli', 'rotini', 'ziti', 'farfalle', 'tortellini', 'tortelloni', 'pappardelle', 'capellini', 'angel hair', 'tagliatelle',
      'tagliolini', 'cavatappi', 'bucatini', 'gemelli', 'conchiglie', 'cannelloni', 'manicotti', 'paccheri', 'orecchiette', 'radiatori', 'campanelle', 'cavatelli', 'ditalini', 'stelline', 'pastina',
    ],
    except: ['spaghetti squash', 'spaghetti sauce', 'angel hair coleslaw', 'angel hair slaw', 'angel hair cabbage'],
    notAfter: new Set(['zucchini', 'squash', 'eggplant', 'cabbage']),
  },
  mushroom: {
    names: ['shiitake', 'cremini', 'crimini', 'portobello', 'portabella', 'chanterelle', 'porcini', 'enoki', 'maitake', 'shimeji', 'morel', 'champignon'],
    except: [],
  },
})
