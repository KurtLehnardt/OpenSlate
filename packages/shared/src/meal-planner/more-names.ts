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
  'de trigo sarraceno', 'sin gluten', 'pan', 'p a n',
]
const PAS_DE_BLE = [
  'de riz', 'de sarrasin', 'de mais', 'de coco', 'de pois chiche', 'de pois chiches', 'de chataigne', 'de manioc', 'de quinoa', 'de millet', 'de sorgho', 'de lentille', 'de lentilles', 'de soja', 'd amande', 'damande', 'sans gluten',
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
      ...each(PLANT_COFFEE, ['latte', 'cappuccino']), 'toffee apple', 'toffee flavoring', 'toffee flavouring', 'toffee extract',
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
    except: ['conch shell pasta', 'conch pasta', 'cinnamon snail', 'snail roll', 'snail bread', 'snail bun', 'pastry snail', 'moule a cake', 'moule a tarte'],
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
    except: ['pike place', 'carrot lox', 'basa gede', 'tofu sashimi'],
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
export const STAND_INS: Readonly<Record<'plants' | 'noMeat', ReadonlySet<string>>> = Object.freeze({
  plants: new Set(['vegan']),
  noMeat: new Set(['vegan', 'vegetarian', 'veggie', 'meatless']),
})
