import { describe, expect, it } from 'vitest'
import { MAX_SPLIT_CHARS } from '@skylite/shared'
import { parseSharedItem } from './item'

const item = (...parts: unknown[]) => parseSharedItem(JSON.stringify({ version: 1, parts }))
const link = (url: unknown) => ({ kind: 'link', url })
const text = (value: unknown) => ({ kind: 'text', text: value })
const picture = { kind: 'file', type: 'image/jpeg' }
const PAGE = 'https://www.example.com/soup?a=1#top'

describe('a shared item', () => {
  it('is a link, a text or pictures', () => {
    expect(item(link(PAGE))).toEqual({ kind: 'link', url: PAGE })
    expect(item(text('Soup\n1 onion'))).toEqual({ kind: 'text', text: 'Soup\n1 onion' })
    expect(item(picture, picture)).toEqual({ kind: 'pictures', files: ['1.jpg', '2.jpg'] })
  })

  it('a plain http link reaches the screen, which says why it cannot be used', () => {
    expect(item(link('http://www.example.com/soup'))).toEqual({ kind: 'link', url: 'http://www.example.com/soup' })
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/hosts',
    'skylite:///settings/data',
    'https://',
    'https:///etc',
    'https://a b',
    `https://www.example.com/${'a'.repeat(2048)}`,
    7,
    null,
  ])('refuses the address %s', (url) => {
    expect(item(link(url))).toBeNull()
  })

  it.each([
    ['only the address', PAGE],
    ['title and address, as from Safari', `Best Ever Tomato Soup (Easy, 30 Minutes!) | Example Kitchen\n${PAGE}`],
    ['the same on one line', `Mrs. Lee's Tomato Soup - Example Kitchen ${PAGE}`],
    ['the address first', `${PAGE}\n\nTomato soup, beans and 1,000 herbs`],
    ['a few words of the app', `Look at this! ${PAGE}`],
  ])('a page that was shared as a text is a link: %s', (_, value) => {
    expect(item(text(value))).toEqual({ kind: 'link', url: PAGE })
  })

  it('a pin with the words of the app around it is a link', () => {
    expect(item(text('Check out this Pin on Pinterest: Tomato soup https://pin.it/abc123'))).toEqual({ kind: 'link', url: 'https://pin.it/abc123' })
  })

  it.each([
    ['one line for each thing', `Garlic toast\n2 slices of bread, 1 clove of garlic\n${PAGE}`],
    ['two lines', `Garlic toast\nRub the toast with garlic ${PAGE}`],
    ['amounts on one line', `Garlic toast: 2 slices of bread, 1 clove of garlic ${PAGE}`],
    ['steps on one line', `Toast the bread. Rub it with garlic. ${PAGE}`],
    ['a long line', `${'Rub the toast with garlic '.repeat(6)}${PAGE}`],
    ['a source under the recipe', `Soup\n1 onion\n1 l water\nFrom ${PAGE}`],
    ['two addresses', `${PAGE} ${PAGE}`],
  ])('a short recipe stays a text with its source: %s', (_, value) => {
    expect(item(text(value))).toEqual({ kind: 'text', text: value })
  })

  it('refuses text that is empty, too long or no text', () => {
    for (const value of ['', ' \n ', 'a'.repeat(MAX_SPLIT_CHARS + 1), 7, null, ['a']]) expect(item(text(value))).toBeNull()
    expect(item(text('a'.repeat(MAX_SPLIT_CHARS)))).not.toBeNull()
  })

  it('takes no path and no name from the item', () => {
    const files = item({ ...picture, name: '../../secret.jpg', path: '/etc/hosts', file: 'x' })
    expect(files).toEqual({ kind: 'pictures', files: ['1.jpg'] })
  })

  it('passes over parts that only a later version knows, and keeps the places of the others', () => {
    expect(item({ kind: 'file', type: 'application/pdf' }, picture)).toEqual({ kind: 'pictures', files: ['2.jpg'] })
    expect(item({ kind: 'file', type: 'toString' }, { kind: 'mail' }, null, 7, text('Soup'))).toEqual({ kind: 'text', text: 'Soup' })
    expect(item({ kind: 'file', type: 'application/pdf' })).toBeNull()
  })

  it('refuses more pictures than one recipe can have', () => {
    expect(item(...Array(6).fill(picture))).not.toBeNull()
    expect(item(...Array(7).fill(picture))).toBeNull()
  })

  it.each(['', 'no json', 'null', '7', '[]', '{}', '{"version":1}', '{"version":1,"parts":{}}', '{"version":2,"parts":[{"kind":"text","text":"Soup"}]}', '{"parts":[{"kind":"text","text":"Soup"}]}'])(
    'refuses %s',
    (json) => {
      expect(parseSharedItem(json)).toBeNull()
    }
  )
})
