/** The source scan D2 relies on: each way of writing a query is found, and one it cannot find is reported. */
import { describe, expect, it } from 'vitest'
import { scanSources } from './query-keys'

const scan = (text: string, ...more: string[]) => scanSources([text, ...more].map((t, i) => ({ path: `f${i}.tsx`, text: t })))
const patterns = (text: string, ...more: string[]) => scan(text, ...more).definitions.map((d) => d.pattern)

describe('the source scan of queries', () => {
  it.each([
    ['written in the call', `useQuery({ queryKey: ['a', id], queryFn: async () => 1 })`],
    ['with a short queryFn', `useQuery({ queryKey: ['a', id], queryFn })`],
    ['with queryFn as a method', `useQuery({ queryKey: ['a', id], async queryFn() { return 1 } })`],
    ['with queryFn through a spread', `useQuery({ ...base, queryKey: ['a', id] })`],
    ['with a type argument', `useQuery<Row[]>({ queryKey: ['a', id], queryFn })`],
    ['in useQueries', `useQueries({ queries: ids.map((id) => ({ queryKey: ['a', id], queryFn: load })) })`],
    ['prefetched', `queryClient.prefetchQuery({ queryKey: ['a', id], queryFn })`],
    ['with a constant in the key', `const A_KEY = 'a'\nuseQuery({ queryKey: [A_KEY, id], queryFn })`],
    ['in options kept apart', `const options = (id: string) => ({ queryKey: ['a', id], queryFn: load })\nuseQuery(options(id))`],
  ])('finds a query %s', (_how, text) => {
    expect(scan(text)).toMatchObject({ definitions: [{ pattern: ['a', null] }], unreadable: [] })
  })

  it('reports a key it cannot read, a short one included', () => {
    expect(scan(`useQuery({ queryKey, queryFn })`)).toEqual({ definitions: [{ where: 'f0.tsx: queryKey', pattern: null }], unreadable: [] })
    expect(patterns(`useQuery({ queryKey: [...prefix, id], queryFn })`)).toEqual([null])
  })

  it('reports a call that reads a query it cannot find', () => {
    expect(scan(`useQuery(options)`).unreadable).toEqual(['f0.tsx: useQuery(options)'])
    expect(scan(`useQuery({ ...somewhere(id), enabled })`).unreadable).toEqual(['f0.tsx: useQuery({ ...somewhere(id), enabled })'])
    expect(scan(`useQueries({ queries })`).unreadable).toEqual(['f0.tsx: useQueries({ queries })'])
  })

  it('finds options built in another file, and does not take a filter for a query', () => {
    const built = `export function rowsQuery(id: string) { return { queryKey: ['rows', id], queryFn: load } }`
    expect(scan(`useQuery({ ...rowsQuery(id), staleTime: 0 })`, built)).toMatchObject({ definitions: [{ pattern: ['rows', null] }], unreadable: [] })
    expect(scan(`queryClient.invalidateQueries({ queryKey: ['a'] })\nqueryClient.setQueryData(['a'], 1)`)).toEqual({ definitions: [], unreadable: [] })
  })
})
