// Compares what Vision found with what a person sees (README.md).
//
//   node score.mjs tune tuning.json          tries the thresholds on the tuning half and prints the best of each kind
//   node score.mjs score raw.json [--list]   scores one half with the thresholds of thresholds.json
//
// The first command writes thresholds.json. The second one changes nothing.
import { readFileSync, writeFileSync } from 'node:fs'
import { compare, foodsInLabels, foodsInText } from './match.mjs'

const here = (name) => new URL(name, import.meta.url)
const photos = JSON.parse(readFileSync(here('photos.json'), 'utf8'))
const [command, file, option] = process.argv.slice(2)
const raw = JSON.parse(readFileSync(file, 'utf8'))
const half = photos.filter((photo) => raw[photo.id])

const CUTS = ['half', 'third', 'fifth']
const all = (levels, lowest) => Object.fromEntries(levels.map((level) => [level, lowest]))

/** What can be combined. `labels` and `text` are thresholds by level. */
const KINDS = {
  'whole picture, labels': (l) => ({ labels: { whole: l }, text: {} }),
  'cut-outs, labels': (l) => ({ labels: all(['whole', ...CUTS], l), text: {} }),
  'whole picture, labels and text': (l, t) => ({ labels: { whole: l }, text: { whole: t } }),
  'cut-outs, labels and text': (l, t) => ({ labels: all(['whole', ...CUTS], l), text: all(['whole', 'half', 'third'], t) }),
  'cut-outs, text only': (_, t) => ({ labels: {}, text: all(['whole', 'half', 'third'], t) }),
}

function score(use) {
  const total = { visible: 0, right: 0, wrong: 0, photos: [] }
  for (const photo of half) {
    const { labels, text } = raw[photo.id]
    const names = [...new Set([...foodsInLabels(labels, use.labels), ...foodsInText(text, use.text)])]
    const result = compare(photo, names)
    total.visible += result.visible
    total.right += result.right.length
    total.wrong += result.wrong.length
    total.photos.push({ id: photo.id, ...result })
  }
  return total
}

const percent = (part, whole) => `${Math.round((100 * part) / whole)} %`
const row = (name, s) => `| ${name} | ${s.right} of ${s.visible} (${percent(s.right, s.visible)}) | ${s.wrong} | ${s.right >= 5 * s.wrong && s.right * 2 >= s.visible ? 'yes' : 'no'} |`
const HEAD = '| Method | Found | Wrong names | Gate |\n|---|---|---|---|'

if (command === 'tune') {
  const steps = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.8, 0.9]
  const chosen = {}
  for (const [kind, build] of Object.entries(KINDS)) {
    const tried = steps.flatMap((l) => [0.3, 0.5, 1].map((t) => ({ l, t, s: score(build(l, t)) })))
    // "careful" keeps the wrong names within the gate, "greedy" finds the most, whatever it costs.
    const within = tried.filter(({ s }) => s.right >= 5 * s.wrong)
    const best = (some) => some.toSorted((a, b) => b.s.right - a.s.right || a.s.wrong - b.s.wrong || b.l - a.l)[0]
    // Where nothing stays within the gate, "careful" is the setting that comes closest to it.
    const nearest = tried.toSorted((a, b) => b.s.right - 5 * b.s.wrong - (a.s.right - 5 * a.s.wrong))[0]
    const [careful, greedy] = [within.length > 0 ? best(within) : nearest, best(tried)]
    chosen[kind] = { careful: build(careful.l, careful.t), greedy: build(greedy.l, greedy.t) }
  }
  writeFileSync(here('thresholds.json'), JSON.stringify(chosen, null, 1) + '\n')
}

const thresholds = JSON.parse(readFileSync(here('thresholds.json'), 'utf8'))
for (const [title, mode] of [['Few wrong names (the gate allows one for five right ones)', 'careful'], ['As many as possible', 'greedy']]) {
  console.log(`\n${title}\n\n${HEAD}`)
  for (const kind of Object.keys(KINDS)) console.log(row(kind, score(thresholds[kind][mode])))
}
if (option === '--list') {
  for (const mode of ['careful', 'greedy']) {
    console.log(`\n${mode}, cut-outs, labels and text`)
    for (const p of score(thresholds['cut-outs, labels and text'][mode]).photos) console.log(`- ${p.id}: ${p.right.length} of ${p.visible}. Right: ${p.right.join(', ') || '-'}. Wrong: ${p.wrong.join(', ') || '-'}.`)
  }
}
