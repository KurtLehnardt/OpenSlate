import { describe, expect, it } from 'vitest'
import { guessSide } from './guess'

const guess = (text: string) => guessSide(text, '2026-12-01')

describe('a recipe', () => {
  it.each([
    ['with a heading', 'Tomato soup\nIngredients\n2 lb tomatoes\n1 onion\nInstructions\nCook.'],
    ['with amounts', 'Pancakes\n2 cups flour\n1 cup milk\n2 eggs\nMix and fry.'],
    ['with counts only', 'Guacamole\n3 avocados\n1 lime\n1 onion\nsalt\nMash it all.'],
    ['with the day it is for', 'Mom guacamole for Dec 24\n3 avocados\n1 lime\nMash at 5 pm.'],
    ['in one sentence', 'Boil the pasta for 10 minutes, drain, add butter and cheese.'],
    ['with a weekday', 'Sunday roast\nRub the beef with salt. Roast at 400 for 2 hours. Rest until 6 pm Sunday.'],
    ['with one amount', 'Cinnamon toast\n1 tbsp sugar\nbread, butter, cinnamon'],
    ['with times of the day', 'Overnight oats\nhalf a cup of oats\nmilk\nSoak from 9 pm to 7 am'],
    ['from a blog', 'Posted on December 3, 2026\nBest brownies\nMelt chocolate with butter, stir in eggs and sugar, bake 25 minutes.'],
    ['in German', 'Pfannkuchen\nZutaten\n250 g Mehl\n500 ml Milch\n3 Eier'],
    ['in German with spoons', 'Salatdressing\nZutaten:\n3 EL Öl\n1 EL Essig\n1 TL Senf'],
    ['in Spanish', 'Tortilla\nIngredientes\n6 huevos\n4 patatas\n1 cebolla'],
    ['in French', 'Crêpes\nIngrédients\n250 g de farine\n4 oeufs\n1/2 l de lait'],
    ['in two parts', 'Meatballs\n1 lb beef\n1/2 cup crumbs\nFor the sauce\n1 can tomatoes'],
    ['below the day of the meal', 'Thanksgiving, Nov 25\nTurkey\n1 turkey, 12 lb\nbutter\nRoast 9:00 AM to 1:00 PM'],
    // These were guessed right before there were more signs, and have to stay so.
    ['with the time it was posted', 'Pancakes\nPosted Dec 12, 2026 at 5 PM\n2 cups flour\n1 cup milk'],
    ['with the day and the time of the meal', 'Christmas punch\nDec 24, 6 PM\n2 cups juice\n1 cup cider'],
    ['with a heading that says for how many', 'Chili for the game on Dec 12 at 6 PM\n**Ingredients (serves 8):**\nbeef, beans'],
    ['with a heading and the amounts behind it', 'Soup for Friday, 6 PM\nIngredients 1 onion, 2 carrots'],
    ['for a trip, with a time below the amounts', 'Trip granola bars\n2 cups oats\n1/2 cup honey\nPress in a pan, cut on Sunday 5 PM'],
    ['with a heading for a part', 'Cake for Saturday 3 PM\nIngredients for the glaze\nsugar'],
  ])('%s', (_, text) => {
    expect(guess(text)).toBe('recipe')
  })
})

describe('a text with events', () => {
  it.each([
    ['a mail of the school', 'Dear families,\nDec 12 Winter concert 6:00 PM\nDec 18 Class party 2:00 PM'],
    ['an invitation', 'You are invited to Mia birthday party!\nSaturday, December 19 at 3 PM\n12 Oak Street\nRSVP to Jane'],
    ['one sentence', 'Hi all, the parent meeting is on Tuesday, December 15 at 7pm in the library.'],
    ['dates in numbers', '12/14 Dentist 9:30 AM\n12/16 Haircut 4 PM'],
    ['a bake sale with amounts', 'Bake sale Dec 11, 3:00 PM\nPlease bring:\n2 cups sugar\n1 lb butter'],
    ['a potluck with amounts', 'Class potluck\nFriday, Dec 18, 5:30 PM, Gym\nSign up:\n2 cans soda\n3 lbs chicken'],
    ['a sentence about ingredients', 'Snack duty Dec 14\nIngredients must be nut free.\nDec 15 Library day 9:00 AM'],
    ['a list of ingredients that is somewhere else', 'Field trip Dec 17, 8:30 AM\nIngredients list for lunch is attached.'],
    ['a run with what to bring', 'Fun run\nDec 20 9:00 AM\n500 ml water bottle\n200 g snack'],
    ['a mail in German', 'Liebe Eltern,\nam 12. Dezember um 18:00 Uhr ist das Winterkonzert.'],
    ['a list in German', '12.12. Winterkonzert 18:00\n18.12. Klassenfest 14:00'],
    ['a mail in Spanish', 'Estimadas familias: el concierto es el 12 de diciembre a las 18:00.'],
    ['a mail in French', 'Chers parents, la réunion aura lieu le 15 décembre à 19h.'],
    ['a plan of a team', 'Tigers U10\nSat Dec 5 vs Lions 10:00 AM Field 2\nSat Dec 12 at Bears 11:30 AM'],
    ['only chores', 'Please return the form and bring a water bottle.'],
    ['a weekday', 'Chess club meets every Tuesday 3:30 - 4:30 PM in room 12.'],
    ['tomorrow', 'Practice tomorrow at 5 pm is moved to the gym.'],
    ['dates as a computer writes them', '2026-12-12 18:00 Winter concert\n2026-12-18 14:00 Class party'],
    ['days without a time', 'No school Dec 23 - Jan 3\nClasses resume January 4'],
    ['a reminder', 'Reminder: your appointment with Dr. Lee is on 12/15/2026 at 2:15 PM. Reply C to confirm.'],
    ['a class about cooking', 'Cooking class Dec 13, 2 PM\nWe will make soup.\nIngredients are provided.'],
    ['an invitation with one thing to do', 'Dear parents,\nthe party is on Dec 18 at 2 PM. Bake something small if you can.'],
  ])('%s', (_, text) => {
    expect(guess(text)).toBe('events')
  })
})

it('in doubt it is a recipe', () => {
  for (const text of ['***', 'Call the plumber\nBuy milk', 'Tomato soup']) expect(guess(text), text).toBe('recipe')
})
