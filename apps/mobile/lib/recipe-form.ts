import type { RecipeIngredient } from '@skylite/shared'
import { recipeImageFileNameOf } from './recipe-image'

/** One entry per non-empty line; surrounding whitespace trimmed. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}

/** Free-text ingredient lines -> stored ingredients (the whole line is the item). */
export function ingredientsFromText(text: string): RecipeIngredient[] {
  return splitLines(text).map((item) => ({ item, quantity: '', unit: '' }))
}

/** Stored ingredients -> one editable line each ("2 cups flour"). */
export function ingredientsToText(ingredients: readonly RecipeIngredient[]): string {
  return ingredients
    .map((i) => [i.quantity, i.unit, i.item].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n')
}

// ---------------------------------------------------------------------------
// Recipe photo (issue #170)
// ---------------------------------------------------------------------------

/**
 * What the form holds for the recipe's picture. Nothing is copied or deleted
 * until Save: picking only keeps the shrunk cache copy, removing only marks it.
 */
export interface RecipePhotoState {
  /** recipes.image_url when the form opened (null for a new recipe). */
  original: string | null
  /** The shrunk copy the user picked (a cache uri), not saved yet. */
  picked: string | null
  /** The user removed the recipe's saved picture. */
  removed: boolean
}

export function initialPhotoState(original: string | null | undefined): RecipePhotoState {
  return { original: original ?? null, picked: null, removed: false }
}

/** A picked picture replaces whatever was there, including an earlier pick. */
export function photoAfterPick(state: RecipePhotoState, uri: string): RecipePhotoState {
  return { ...state, picked: uri, removed: false }
}

/**
 * Remove the picture. A pick that was never saved is simply dropped (the
 * saved picture, if any, comes back into view); only a saved picture is marked removed.
 */
export function photoAfterRemove(state: RecipePhotoState): RecipePhotoState {
  if (state.picked) return { ...state, picked: null }
  return recipeImageFileNameOf(state.original) ? { ...state, removed: true } : state
}

export type PhotoView = { kind: 'none' } | { kind: 'picked'; uri: string } | { kind: 'stored'; name: string }

/** What the form shows now. */
export function photoView(state: RecipePhotoState): PhotoView {
  if (state.picked) return { kind: 'picked', uri: state.picked }
  const name = state.removed ? null : recipeImageFileNameOf(state.original)
  return name ? { kind: 'stored', name } : { kind: 'none' }
}

/** The button text: Add photo with none, Change photo otherwise. */
export function photoButtonLabel(state: RecipePhotoState): 'Add photo' | 'Change photo' {
  return photoView(state).kind === 'none' ? 'Add photo' : 'Change photo'
}

/** Whether Remove photo is offered. */
export function canRemovePhoto(state: RecipePhotoState): boolean {
  return photoView(state).kind !== 'none'
}

export interface PhotoSavePlan {
  /** Shrunk cache copy to copy into recipe-images/ before the row is written, or null. */
  store: string | null
  /** 'keep' leaves image_url alone, 'clear' writes null, 'set' writes the new file value (buildRecipeImageValue of the stored name). */
  write: 'keep' | 'clear' | 'set'
  /** The saved file value to move to the trash once the row is written, or null. */
  release: string | null
}

/**
 * What Save does with the picture. An untouched form leaves the column alone
 * (so an old value this app cannot show is never rewritten). The replaced or
 * removed picture is released only after the row is written.
 */
export function planPhotoSave(state: RecipePhotoState): PhotoSavePlan {
  const savedFile = recipeImageFileNameOf(state.original) ? state.original : null
  if (state.picked) return { store: state.picked, write: 'set', release: savedFile }
  if (state.removed) return { store: null, write: 'clear', release: savedFile }
  return { store: null, write: 'keep', release: null }
}

/** True when the picture would change on Save. */
export function photoChanged(state: RecipePhotoState): boolean {
  return planPhotoSave(state).write !== 'keep'
}
