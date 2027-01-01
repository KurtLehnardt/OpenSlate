import { describe, expect, it } from 'vitest'
import { textBlocks } from './text-blocks'

describe('the blocks of a long text', () => {
  it.each<[string, string]>([
    ['nothing', ''],
    ['one line', 'Concert on March 11'],
    ['many lines', Array.from({ length: 900 }, (_, i) => `Line ${i} of the newsletter`).join('\n')],
    ['empty lines', `${'\n'.repeat(50)}a\n\n\nb${'\n'.repeat(40)}`],
    ['very short lines', 'a\n'.repeat(10_000)],
    ['long lines', Array.from({ length: 9 }, () => 'word '.repeat(430)).join('\n')],
    ['one endless line', 'x'.repeat(20_000)],
    ['an endless line of emoji', `a${'🌶'.repeat(5_000)}`],
  ])('of %s are small, and together exactly the text', (_name, text) => {
    const blocks = textBlocks(text)
    expect(blocks.join('')).toBe(text)
    for (const block of blocks) {
      expect(block.length).toBeGreaterThan(0)
      expect(block.length).toBeLessThanOrEqual(600)
      expect(block.split('\n').length).toBeLessThanOrEqual(16)
      expect(block).not.toMatch(/^[\udc00-\udfff]|[\ud800-\udbff]$/)
    }
  })

  it('end after a line where they can, and otherwise after a word', () => {
    const lines = textBlocks('A line of the newsletter.\n'.repeat(100))
    expect(lines.slice(0, -1).every((b) => b.endsWith('.\n'))).toBe(true)
    expect(textBlocks('word '.repeat(430)).slice(0, -1).every((b) => b.endsWith(' '))).toBe(true)
  })
})
