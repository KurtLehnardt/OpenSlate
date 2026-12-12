import { describe, expect, it } from 'vitest'
import {
  MAX_RECIPE_IMAGE_SIDE,
  RECIPE_IMAGE_DIR,
  buildRecipeImageValue,
  recipeImageFileName,
  recipeImageFileNameOf,
  recipeImageTarget,
} from './recipe-image'

describe('recipeImageFileNameOf', () => {
  it('returns the name of a file: value', () => {
    expect(recipeImageFileNameOf('file:abc123.jpg')).toBe('abc123.jpg')
    expect(recipeImageFileNameOf('  file:abc123.png ')).toBe('abc123.png')
  })

  it('treats none, icons, web addresses and unsafe names as no picture', () => {
    for (const v of [null, undefined, '', 'icon:star', 'https://example.test/a.jpg', 'file:', 'file:../a.jpg', 'file:a/b.jpg', 'file:a.txt', 'file:.hidden.jpg']) {
      expect(recipeImageFileNameOf(v)).toBeNull()
    }
  })
})

describe('buildRecipeImageValue and recipeImageFileName', () => {
  it('builds a file: value from a safe name and refuses an unsafe one', () => {
    expect(buildRecipeImageValue('a1.jpg')).toBe('file:a1.jpg')
    expect(() => buildRecipeImageValue('../a.jpg')).toThrow()
    expect(() => buildRecipeImageValue('a.exe')).toThrow()
  })

  it('names a new picture <id>.jpg and round trips through the value', () => {
    const name = recipeImageFileName('0123abcd-4567')
    expect(name).toBe('0123abcd-4567.jpg')
    expect(recipeImageFileNameOf(buildRecipeImageValue(name))).toBe(name)
    expect(() => recipeImageFileName('../x')).toThrow()
  })

  it('uses its own folder', () => {
    expect(RECIPE_IMAGE_DIR).toBe('recipe-images')
  })
})

describe('recipeImageTarget', () => {
  it('needs no shrinking when the longest side already fits', () => {
    expect(recipeImageTarget(800, 600)).toBeNull()
    expect(recipeImageTarget(MAX_RECIPE_IMAGE_SIDE, 10)).toBeNull()
  })

  it('scales the longest side down to the limit and keeps the aspect ratio', () => {
    expect(recipeImageTarget(4000, 3000)).toEqual({ width: 1600, height: 1200 })
    expect(recipeImageTarget(3000, 6000)).toEqual({ width: 800, height: 1600 })
  })

  it('never produces a zero side', () => {
    expect(recipeImageTarget(100000, 10)).toEqual({ width: 1600, height: 1 })
  })

  it('returns null for a size it cannot use', () => {
    expect(recipeImageTarget(0, 100)).toBeNull()
    expect(recipeImageTarget(Number.NaN, 100)).toBeNull()
    expect(recipeImageTarget(-5, 100)).toBeNull()
  })
})
