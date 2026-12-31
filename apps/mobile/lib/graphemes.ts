/**
 * Splits text into what a person sees as one character, for a runtime without Intl.Segmenter (Hermes has none). An
 * approximation: a combining mark, variation selector, joiner or skin-tone modifier joins the previous character, the
 * character after a joiner joins it, and regional indicators pair up into flags. Pure.
 */

/** A cluster continues on these: marks, variation selectors, joiners, skin tones, tags. */
// eslint-disable-next-line no-misleading-character-class -- the joiner and skin-tone code points are listed on purpose
const EXTEND = /^[\p{M}\u200C\u200D\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]$/u
const REGIONAL = /^[\u{1F1E6}-\u{1F1FF}]$/u

export function clusters(text: string): string[] {
  const out: string[] = []
  let afterJoiner = false
  let regional = 0
  for (const ch of text) {
    const joins = out.length > 0 && (afterJoiner || EXTEND.test(ch) || (REGIONAL.test(ch) && regional % 2 === 1))
    regional = REGIONAL.test(ch) ? regional + 1 : 0
    afterJoiner = ch === '\u200D'
    if (joins) out[out.length - 1] += ch
    else out.push(ch)
  }
  return out
}
