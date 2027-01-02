/** What Alexa writes down is rarely what is in the app, letter for letter. */
import { describe, expect, it } from 'vitest'
import { findChores, findPeople, readDone, readItems } from './match'

const CHORES = ['Wash dishes', 'Unload dishwasher', 'Clean room', 'Vacuum the living room', 'Brush teeth (morning)', 'Brush teeth (evening)', 'Laundry', 'Feed Max'].map((title) => ({ title }))

describe('findChores', () => {
  it.each<[string, string[]]>([
    ['the dishes', ['Wash dishes']],
    ['dish washer', ['Unload dishwasher']],
    ['cleaning my room', ['Clean room']],
    ['brushing teeth', ['Brush teeth (morning)', 'Brush teeth (evening)']],
    ['teeth in the morning', ['Brush teeth (morning)']],
    ['the living room', ['Vacuum the living room']],
    ['laundries', ['Laundry']],
    ['feed max', ['Feed Max']],
    ['mow the lawn', []],
    ['', []],
    ['the', []],
  ])('%j', (said, titles) => {
    expect(findChores(CHORES, said).map((c) => c.title)).toEqual(titles)
  })
})

describe('findPeople', () => {
  const people = ['Toby', 'Emma', 'Mary Ann', 'José', 'Al', ''].map((name) => ({ name }))
  it.each<[string, string[]]>([
    ['tobi', ['Toby']],
    ["Emma's", ['Emma']],
    ['mary', ['Mary Ann']],
    ['jose', ['José']],
    ['al', ['Al']],
    ['ed', []],
    ['', []],
  ])('%j', (said, names) => {
    expect(findPeople(people, said).map((p) => p.name)).toEqual(names)
  })
})

describe('the words around', () => {
  it.each<[string, string, string | null]>([
    ['dishes as done for Toby', 'dishes', 'Toby'],
    ['dishes for toby as done', 'dishes', 'toby'],
    ['clean room was finished by emma', 'clean room', 'emma'],
    ['the laundry is done', 'the laundry', null],
    ['take out the trash', 'take out the trash', null],
    ['as done', '', null],
  ])('of %j', (said, chore, who) => {
    expect(readDone(said)).toEqual({ chore, who })
  })

  it.each([['milk to the grocery list', 'milk'], ['milk and eggs to groceries', 'milk and eggs'], ['bananas to our shopping list', 'bananas'], ['eggs to go', 'eggs to go'], ['to the list', '']])('of %j', (said, items) => {
    expect(readItems(said)).toBe(items)
  })
})
