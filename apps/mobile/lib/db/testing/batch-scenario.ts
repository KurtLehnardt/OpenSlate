import type { Driver } from '../driver'

/** Shared batch scenario; every driver flavour must produce identical results. */
export async function batchScenario(d: Driver) {
  await d.exec('CREATE TABLE b (id INTEGER PRIMARY KEY, v TEXT NOT NULL)')
  const inserted = await d.batch('INSERT INTO b (id, v) VALUES (?, ?)', [
    [1, 'a'],
    [2, 'b'],
    [3, 'c'],
  ])
  const updated = await d.batch('UPDATE b SET v = ? WHERE id = ?', [
    ['x', 1],
    ['y', 99],
  ])
  const failed = await d
    .batch('INSERT INTO b (id, v) VALUES (?, ?)', [
      [4, 'd'],
      [1, 'duplicate'],
    ])
    .then(
      () => 'resolved',
      (e: Error) => (/UNIQUE/.test(e.message) ? 'rejected: UNIQUE' : `rejected: ${e.message}`)
    )
  const rolledBack = await d
    .tx(async (t) => {
      await t.batch('INSERT INTO b (id, v) VALUES (?, ?)', [[5, 'e']])
      throw new Error('outer fails')
    })
    .then(
      () => 'resolved',
      () => 'rejected'
    )
  const committed = await d.tx((t) => t.batch('INSERT INTO b (id, v) VALUES (?, ?)', [[6, 'f']]))
  const empty = await d.batch('INSERT INTO b (id, v) VALUES (?, ?)', [])
  const rows = await d.all<{ id: number; v: string }>('SELECT id, v FROM b ORDER BY id')
  return { inserted, updated, failed, rolledBack, committed, empty, rows }
}

export const BATCH_EXPECTED = {
  inserted: { changes: 3 },
  updated: { changes: 1 },
  failed: 'rejected: UNIQUE',
  rolledBack: 'rejected',
  committed: { changes: 1 },
  empty: { changes: 0 },
  rows: [
    { id: 1, v: 'x' },
    { id: 2, v: 'b' },
    { id: 3, v: 'c' },
    { id: 6, v: 'f' },
  ],
}
