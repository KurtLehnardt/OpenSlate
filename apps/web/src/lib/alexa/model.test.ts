/**
 * The interaction model that is pasted into the Alexa developer console (alexa/interaction-model.en-US.json): the rules of
 * Amazon that can be checked here (docs/specs/smart-home.md, sources 64 and 65), and that skill.ts knows every intent.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

interface Intent {
  name: string
  slots?: { name: string; type: string }[]
  samples: string[]
}
const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8')
const { invocationName, intents } = (JSON.parse(read('../../../alexa/interaction-model.en-US.json')) as { interactionModel: { languageModel: { invocationName: string; intents: Intent[] } } }).interactionModel.languageModel
const own = intents.filter((i) => !i.name.startsWith('AMAZON.'))
const slotsIn = (sample: string) => [...sample.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1])

describe('the invocation name', () => {
  it('has two words or more, and none that Amazon does not allow', () => {
    expect(invocationName).toMatch(/^[a-z']+(?: [a-z']+)+$/)
    const taken = 'run start play resume use launch ask open tell load begin enable to from in using with about for that by if and whether alexa amazon echo computer skill app the a an of'.split(' ')
    expect(invocationName.split(' ').filter((w) => taken.includes(w))).toEqual([])
  })
})

describe('the intents', () => {
  it('are the ones that the skill knows', () => {
    const code = read('skill.ts')
    for (const { name } of intents.filter((i) => i.name !== 'AMAZON.FallbackIntent')) expect(code).toContain(`'${name}'`)
    for (const [, name] of code.matchAll(/'([A-Za-z]+Intent)'/g)) expect(own.map((i) => i.name)).toContain(name)
  })

  it('have the ones of Amazon that every skill needs', () => {
    expect(intents.map((i) => i.name)).toEqual(expect.arrayContaining(['AMAZON.HelpIntent', 'AMAZON.StopIntent', 'AMAZON.CancelIntent', 'AMAZON.NavigateHomeIntent']))
  })

  it.each(own.map((i) => [i.name, i] as const))('%s', (_name, { slots = [], samples }) => {
    expect(samples.length).toBeGreaterThan(2)
    const names = slots.map((s) => s.name)
    for (const sample of samples) {
      expect(sample).toMatch(/^[a-z'{} ]+$/)
      for (const slot of slotsIn(sample)) expect(names).toContain(slot)
    }
    for (const name of names) expect(samples.some((s) => slotsIn(s).includes(name))).toBe(true)
    // Free text: only one in an intent, never beside another slot, and never without words around it.
    const free = slots.filter((s) => s.type === 'AMAZON.SearchQuery').map((s) => s.name)
    expect(free.length).toBeLessThan(2)
    for (const sample of samples.filter((s) => slotsIn(s).some((n) => free.includes(n)))) {
      expect(slotsIn(sample)).toHaveLength(1)
      expect(sample.replace(/\{[a-z]+\}/, '').trim()).not.toBe('')
    }
  })

  it('no sentence belongs to two of them', () => {
    const all = own.flatMap((i) => i.samples)
    expect(all.filter((s, at) => all.indexOf(s) !== at)).toEqual([])
  })
})
