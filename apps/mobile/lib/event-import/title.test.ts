import { describe, expect, it } from 'vitest'
import { addressLike, cleanTitle, splitLocation, streetLike, titleLike } from './title'

describe('cleanTitle', () => {
  it.each([
    ['• Chess club -', 'Chess club'],
    ['1. Dentist', 'Dentist'],
    ['Reminder: Your dental appointment with Dr. Patel is', 'Dental appointment with Dr. Patel'],
    ['Please join us for team pizza night on', 'Team pizza night'],
    ["You're invited to the Spring Fling at", 'Spring Fling'],
    ['Lunch at', 'Lunch'],
    ['SPRING FESTIVAL', 'Spring Festival'],
    ['Open 11am-9pm daily', 'Open 11am-9pm'],
    ['  soccer   practice  ', 'Soccer practice'],
  ])('%s -> %s', (raw, expected) => {
    expect(cleanTitle(raw)).toBe(expected)
  })

  it.each(['', '---', '12', 'BYE WEEK', 'TBD', 'Thanks,', 'Free admission!', 'a'])('is not a title: %j', (raw) => {
    expect(cleanTitle(raw)).toBe('')
  })
})

describe('titleLike', () => {
  it('accepts short names and refuses sentences', () => {
    expect(titleLike('No school')).toBe(true)
    expect(titleLike('Picture Day')).toBe(true)
    expect(titleLike('Please bring a signed permission slip')).toBe(false)
    expect(titleLike('Questions? Call the office')).toBe(false)
    expect(titleLike('Have a great weekend.')).toBe(false)
    expect(titleLike('One two three four five six seven')).toBe(false)
  })
})

describe('addresses and places', () => {
  it('knows a street address', () => {
    expect(streetLike('410 Industrial Way')).toBe(true)
    expect(streetLike('22 Oak Street')).toBe(true)
    expect(streetLike('Please arrive 10 minutes early')).toBe(false)
    expect(streetLike('Library books due')).toBe(false)
  })
  it('knows a named place', () => {
    expect(addressLike('Westside Park')).toBe(true)
    expect(addressLike('Games, food trucks and live music')).toBe(false)
  })
})

describe('splitLocation', () => {
  it('takes @ and at before a capitalised place', () => {
    expect(splitLocation('Game vs Rockets @ Riverside Park')).toEqual({ rest: 'Game vs Rockets', location: 'Riverside Park', badTime: false })
    expect(splitLocation('Dinner at Grandma\'s House.')).toEqual({ rest: 'Dinner', location: "Grandma's House", badTime: false })
  })
  it('leaves lowercase "at" alone', () => {
    expect(splitLocation('Lunch at noon').location).toBeNull()
    expect(splitLocation('Meet at the gym').location).toBeNull()
  })
})
