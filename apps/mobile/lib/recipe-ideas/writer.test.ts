/** The copied types are the ones of lib/ai. `tsc` checks this file, so a difference stops the build. */
import { expect, it } from 'vitest'
import { AI_ERRORS, type AiErrorCode } from '../ai/errors'
import type * as ai from '../ai/types'
import type * as copy from './writer'

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <A, B>(equal: Same<A, B>) => equal

it('has the same types as lib/ai', () => {
  const all = [
    same<copy.WriterId, ai.WriterId>(true),
    same<copy.AiErrorCode, AiErrorCode>(true),
    same<copy.Usage, ai.Usage>(true),
    same<copy.Failure, ai.Failure>(true),
    same<copy.RecipePayload, ai.RecipePayload>(true),
    same<copy.RecipeAnswer, ai.RecipeAnswer>(true),
    same<copy.Result<copy.RecipeAnswer>, ai.Result<ai.RecipeAnswer>>(true),
  ]
  expect(all).not.toContain(false)
})

it('takes a writer of lib/ai, and knows each of its errors', () => {
  const fits = (writer: ai.RecipeWriter): copy.RecipeOnlyWriter => writer
  expect(fits).toBeTypeOf('function')
  const codes: copy.AiErrorCode[] = Object.keys(AI_ERRORS) as AiErrorCode[]
  expect(codes).toHaveLength(15)
})
