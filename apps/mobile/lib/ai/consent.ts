/**
 * The text a parent agrees to before anything is sent to an AI provider (docs/specs/recipe-ideas.md, 9.4).
 *
 * It must say what lib/ai/payload.ts sends. Each line names in `covers` the parts of a request it speaks of.
 * consent.test.ts sends real requests to a fake fetch and fails when a part of one is in no line, when a line
 * speaks of something that is not sent, or when the text or the parts change and CONSENT_VERSION does not. What iOS
 * adds to every request (`system.*`) is not in the fake fetch. It was read with URLSession and a local server.
 */
import { PROVIDERS } from './providers'
import { PHOTO_PROMPT, promptFor } from './payload'
import type { PlanPayload, ProviderId, RecipePayload } from './types'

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

export function consentText(provider: ProviderId): ConsentText {
  const { company, product } = PROVIDERS[provider]
  return {
    title: `Send recipe data to ${company}?`,
    intro: `When you ask for it, OpenSlate sends this from your device straight to ${company}, the company that runs ${product}.`,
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
        heading: 'To find the foods in a photo',
        lines: [{ text: 'that photo, only after you see it and agree, each time', covers: ['photo.image'] }],
      },
      {
        heading: 'With every request',
        lines: [
          { text: `your API key, so that ${company} knows whose account it is`, covers: ['request.key'] },
          { text: "the name of the model, and OpenSlate's own instructions, which are the same for every family", covers: ['request.model', 'request.instructions'] },
          {
            text: "what your device adds to every request: the languages it is set to, this app's name and version, and versions of its system",
            covers: ['system.accept-language', 'system.user-agent'],
          },
        ],
        after: `${company} also sees the internet address (IP address) of your device. To show the models and to test the key, OpenSlate sends only the key, together with what your device adds to every request.`,
      },
    ],
    notes: [
      'OpenSlate does not add names of family members, your calendar, dates or your location. But recipe titles and your wish are sent as they were typed. If a name is in them, such as "Grandma Rosa\'s soup", it is sent too.',
      `${company} bills your account. It says that it deletes what it received within 30 days, and that it can keep it longer in some cases, for example to enforce its rules or when the law asks for it. OpenSlate's developer receives nothing.`,
      'You can withdraw this consent at any time in the settings.',
    ],
  }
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

export function examplePreviews(): RequestPreview[] {
  return [
    previewOf('To change your plan', promptFor('plan', EXAMPLE_PLAN)),
    previewOf('To write a new recipe', promptFor('recipe', EXAMPLE_RECIPE)),
    // The only text of a photo request. No example is needed: nothing of the family is in it.
    { heading: 'To find the foods in a photo, sent with the photo', text: PHOTO_PROMPT },
  ]
}
