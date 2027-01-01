/**
 * The text a parent agrees to before anything is sent to an AI provider (docs/specs/recipe-ideas.md, 9.4).
 *
 * It must say what lib/ai/payload.ts sends. Each line names in `covers` the parts of a request it speaks of.
 * consent.test.ts sends real requests to a fake fetch and fails when a part of one is in no line, when a line
 * speaks of something that is not sent, or when the text or the parts change and CONSENT_VERSION does not. What iOS
 * adds to every request (`system.*`) is not in the fake fetch. It was read with URLSession and a local server.
 *
 * The same is sent to every receiver. The text names who gets it: a company, or the host of an own address.
 *
 * There are two texts, one about recipes and one about documents. Each has its own version in guard.ts and is agreed to on its own.
 */
import { infoOf } from './providers'
import { MAX_DOCUMENT_CHARS, buildDocumentPayload, photoPrompt, promptFor } from './payload'
import { providerOf, type ConsentKind, type DocumentPayload, type PhotoTask, type PlanPayload, type Receiver, type RecipePayload } from './types'

export interface ConsentLine {
  text: string
  /** Parts of a request, such as `plan.recipes.title`. */
  covers: readonly string[]
  /** Shown in bold: it can say something about a person's health. */
  strong?: boolean
}

export interface ConsentText {
  title: string
  intro: string
  sections: ReadonlyArray<{ heading: string; lines: readonly ConsentLine[]; after?: string }>
  /** Paragraphs below the lists. */
  notes: readonly string[]
}

const introOf = (to: Receiver) => `When you ask for it, OpenSlate sends this from your device straight to ${infoOf(to).company}, ${infoOf(to).whoIsThat}.`

/** What goes with a request of either kind. */
function everyRequest(to: Receiver): ConsentText['sections'][number] {
  const { company } = infoOf(to)
  const own = typeof to !== 'string'
  return {
    heading: 'With every request',
    lines: [
      { text: own ? 'your API key for this address, if you saved one' : `your API key, so that ${company} knows whose account it is`, covers: ['request.key'] },
      { text: "the name of the model, and OpenSlate's own instructions, which are the same for every family", covers: ['request.model', 'request.instructions'] },
      {
        text: "what your device adds to every request: the languages it is set to, this app's name and version, and versions of its system",
        covers: ['system.accept-language', 'system.user-agent'],
      },
    ],
    after: `${company} also sees the internet address (IP address) of your device. ${own ? 'To show the models and to test the address, OpenSlate sends only the key, if you saved one,' : 'To show the models and to test the key, OpenSlate sends only the key,'} together with what your device adds to every request.`,
  }
}

/** Who keeps what, and the way back. */
function lastNotes(to: Receiver): string[] {
  const { company, keeps } = infoOf(to)
  const own = typeof to === 'string' ? null : to
  return [
    `${own ? '' : `${company} bills your account. `}${keeps} OpenSlate's developer receives nothing.`,
    ...(own && !own.encrypted ? ['The connection to this address is not encrypted, so somebody on the same network could read what is sent.'] : []),
    'You can withdraw this consent at any time in the settings.',
  ]
}

export const consentText = (to: Receiver, kind: ConsentKind = 'recipes'): ConsentText => (kind === 'documents' ? documentConsent(to) : recipeConsent(to))

function documentConsent(to: Receiver): ConsentText {
  return {
    title: `Send documents to ${infoOf(to).company}?`,
    intro: introOf(to),
    sections: [
      {
        heading: 'To find events, chores and list items',
        lines: [
          { text: 'a photo of a document, such as a school flyer, with everything that can be seen in it', covers: ['document_photo.image'] },
          {
            text: `the whole text that you paste or that is in a PDF, up to ${String(MAX_DOCUMENT_CHARS / 1000)},000 characters, with the names, addresses, phone numbers and notes about health that are in it`,
            covers: ['document.text'],
            strong: true,
          },
        ],
        after: 'You see each photo and each text first and agree to it, every time. A photo is sent as a smaller copy without the place, the time and the camera. Of a PDF only the text is sent.',
      },
      everyRequest(to),
    ],
    notes: ['OpenSlate does not add names of family members, your calendar, your chores, your lists or your location.', ...lastNotes(to)],
  }
}

function recipeConsent(to: Receiver): ConsentText {
  return {
    title: `Send recipe data to ${infoOf(to).company}?`,
    intro: introOf(to),
    sections: [
      {
        heading: 'To change your plan',
        lines: [
          {
            text: 'titles, main ingredients and general tags of up to 60 of your recipes, each with a number, and how many of their ingredients you have',
            covers: ['plan.recipes.alias', 'plan.recipes.title', 'plan.recipes.mainIngredient', 'plan.recipes.tags', 'plan.recipes.ingredientsOnHand'],
          },
          { text: 'which weekdays and meals to plan', covers: ['plan.fill.weekday', 'plan.fill.meal'] },
          { text: 'what you typed as a wish', covers: ['plan.wish'] },
        ],
        after: "Your family's allergy and diet settings are not sent for a plan.",
      },
      {
        heading: 'To write a new recipe',
        lines: [
          { text: 'the ingredients you chose', covers: ['recipe.use'] },
          {
            text: "your family's diets and the foods to leave out, which can say something about allergies or health",
            covers: ['recipe.diets', 'recipe.leaveOut'],
            strong: true,
          },
          { text: 'what you typed as a wish', covers: ['recipe.wish'] },
        ],
      },
      {
        heading: 'To read a photo',
        lines: [
          { text: 'a photo of your fridge or pantry, to find the foods in it', covers: ['photo.image'] },
          { text: 'the photos of a recipe, such as a handwritten card, to copy the recipe', covers: ['recipe_photo.image'] },
        ],
        after: 'You see each photo first and agree to it, every time. It is sent as a smaller copy without the place, the time and the camera, but with everything that can be seen in it.',
      },
      everyRequest(to),
    ],
    notes: [
      'OpenSlate does not add names of family members, your calendar, dates or your location. But recipe titles and your wish are sent as they were typed. If a name is in them, such as "Grandma Rosa\'s soup", it is sent too.',
      ...lastNotes(to),
    ],
  }
}

// --- Each photo -----------------------------------------------------------------------------------------

export interface PhotoSheetText {
  title: string
  body: string
  send: string
}

const LOOKS_FOR = 'looks for events, chores and things to buy or to bring in it'

/** The sheet that shows what is about to be sent, before every request with a photo. */
export function photoSheetText(to: Receiver, task: PhotoTask, photos: number): PhotoSheetText {
  const { company, product } = infoOf(to)
  const one = photos === 1
  return {
    title: one ? `Send this photo to ${company}?` : `Send these ${photos} photos to ${company}?`,
    body:
      task === 'document_photo'
        ? `${product} ${LOOKS_FOR}. Everything in the picture is sent, so check it for names and other papers.`
        : task === 'photo'
          ? `${product} looks for foods in it. Everything in the picture is sent, so check it for people and papers.`
          : `${product} copies the recipe in ${one ? 'it' : 'them'}. Everything in the ${one ? 'picture' : 'pictures'} is sent, so check for people and other papers.`,
    send: one ? 'Send photo' : 'Send photos',
  }
}

/** The sheet that comes before every request with the text of a document. `cut`: the text was too long to be sent whole. */
export function textSheetText(to: Receiver, cut: boolean): PhotoSheetText {
  const { company, product } = infoOf(to)
  return {
    title: `Send this text to ${company}?`,
    body: `${product} ${LOOKS_FOR}. ${cut ? 'The text is long, so only its first part is sent. Check it' : 'The whole text is sent, so check it'} for names, addresses and phone numbers.`,
    send: 'Send text',
  }
}

/** What "See exactly what is sent" says about the photos that the sheet shows. */
export function photoRequestText(to: Receiver, task: PhotoTask, photos: ReadonlyArray<{ width: number; height: number }>): RequestPreview {
  const sizes = photos.map((p, i) => `${photos.length > 1 ? `Page ${i + 1}: ` : ''}JPEG, ${p.width} × ${p.height} pixels, without the place, the time and the camera.`)
  return { heading: [`The ${photos.length > 1 ? 'photos' : 'photo'} as shown here, and this text:`, ...sizes].join('\n'), text: photoPrompt(task, providerOf(to)) }
}

// --- "See exactly what is sent" ------------------------------------------------------------------------

/** Made up. The point is the form of a request, so no recipe of the family is shown to whoever stands there. */
const EXAMPLE_PLAN: PlanPayload = {
  recipes: [
    { alias: 'r1', title: 'Tomato soup', mainIngredient: 'tomato', tags: ['Quick'], ingredientsOnHand: 4 },
    { alias: 'r2', title: "Grandma Rosa's soup", mainIngredient: 'chicken', tags: ['Italian'], ingredientsOnHand: 6 },
  ],
  fill: [
    { weekday: 'monday', meal: 'dinner' },
    { weekday: 'tuesday', meal: 'dinner' },
  ],
  wish: 'one quick dinner, no pasta',
}
const EXAMPLE_RECIPE: RecipePayload = { use: ['eggs', 'spinach'], leaveOut: ['peanut'], diets: ['vegetarian'], wish: 'in one pan' }

export interface RequestPreview {
  heading: string
  /** The texts of the request, as they are sent. */
  text: string
}

/** The whole text of a request, put together by the code that puts together the real ones. */
export function previewOf(heading: string, prompt: { system: string; user: string }): RequestPreview {
  return { heading, text: `${prompt.system}\n\n${prompt.user}` }
}

const EXAMPLE_DOCUMENT = 'Dear families,\nSpring Concert on Thursday, March 11 at 6:30 PM in the gym.\nPlease return the permission form by March 5.\nBring a water bottle.'

/** The text of a request about a document, as it is sent. Throws when the payload was not prepared. */
export const documentPreview = (payload: DocumentPayload, to: Receiver): RequestPreview => previewOf('To find events, chores and list items', promptFor('document', payload, providerOf(to)))

export function examplePreviews(to: Receiver, kind: ConsentKind = 'recipes'): RequestPreview[] {
  const provider = providerOf(to)
  if (kind === 'documents') {
    return [documentPreview(buildDocumentPayload(EXAMPLE_DOCUMENT).payload, to), { heading: 'To read a photo of a document, sent with the photo', text: photoPrompt('document_photo', provider) }]
  }
  return [
    previewOf('To change your plan', promptFor('plan', EXAMPLE_PLAN, provider)),
    previewOf('To write a new recipe', promptFor('recipe', EXAMPLE_RECIPE, provider)),
    // The question of a photo request. No example is needed: nothing of the family is in it.
    { heading: 'To find the foods in a photo, sent with the photo', text: photoPrompt('photo', provider) },
    { heading: 'To copy a recipe from photos, sent with the photos', text: photoPrompt('recipe_photo', provider) },
  ]
}
