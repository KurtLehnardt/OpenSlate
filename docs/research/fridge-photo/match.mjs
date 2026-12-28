// The pure part of the measurement: names from labels, names from lines of text, and the comparison with the truth.
import { IN_SOUP, LABEL_FOODS, NOTHING, SOUP, TEXT_FOODS } from './foods.mjs'

const words = (text) =>
  text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean)

/** Whether two words differ by at most `limit` letters (added, missing or swapped for another). */
function near(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return false
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length] <= limit
}

/** Small print is often misread by a letter. Short words have to be exact: "pea" and "tea" are different things. */
function same(read, known) {
  if (read === known) return true
  const plain = (word) => word.replace(/(?<=[a-z]{3})(es|s)$/, '')
  if (plain(read) === plain(known)) return true
  if (known.length < 6) return false
  return near(read, known, known.length < 9 ? 1 : 2)
}

const phrases = (names, kind) => names.map((name) => ({ words: words(name), name, kind }))
const KNOWN = [
  ...phrases([...TEXT_FOODS.keys()], 'food'),
  ...phrases(NOTHING, 'nothing'),
  ...phrases(SOUP, 'soup'),
].sort((a, b) => b.words.length - a.words.length || b.name.length - a.name.length)

/** The ingredients that one line of text names. */
export function foodsInLine(text) {
  const line = words(text)
  const found = new Set()
  let soup = false
  for (let at = 0; at < line.length; ) {
    const hit = KNOWN.find((phrase) => phrase.words.every((word, i) => at + i < line.length && same(line[at + i], word)))
    if (hit?.kind === 'soup') soup = true
    if (hit?.kind === 'food') found.add(TEXT_FOODS.get(hit.name))
    at += hit ? hit.words.length : 1
  }
  return soup ? ['soup'] : [...found]
}

/** labels: { level: [[label, confidence, precise, count?]] }. `use` gives the lowest confidence for each level to look at. */
export function foodsInLabels(labels, use) {
  const found = new Set()
  for (const [level, lowest] of Object.entries(use)) {
    for (const [label, confidence] of labels[level] ?? []) {
      const food = LABEL_FOODS.get(label)
      if (food && confidence >= lowest) found.add(food)
    }
  }
  return [...found]
}

export function foodsInText(text, use) {
  const found = new Set()
  for (const [level, lowest] of Object.entries(use)) {
    for (const [line, confidence] of text[level] ?? []) if (confidence >= lowest) for (const food of foodsInLine(line)) found.add(food)
  }
  if (found.has('soup')) for (const name of IN_SOUP) found.delete(name)
  return [...found]
}

/** Right: visible ingredients that were named. Wrong: names that are neither visible nor marked as unclear. */
export function compare(photo, names) {
  const visible = photo.visible.map((entry) => entry.split('/'))
  const right = visible.filter((either) => either.some((name) => names.includes(name))).map((either) => either[0])
  const wrong = names.filter((name) => !visible.some((either) => either.includes(name)) && !photo.unclear.includes(name))
  return { visible: visible.length, right, wrong }
}
