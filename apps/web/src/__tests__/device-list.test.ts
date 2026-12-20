import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { DEVICE_LIST_COLUMNS } from '@/lib/device-list'

const src = (rel: string) => readFileSync(path.resolve(__dirname, '..', rel), 'utf8')

describe('device list columns', () => {
  it('never include the display credential or the pairing code', () => {
    const cols = DEVICE_LIST_COLUMNS.split(',').map((c) => c.trim())
    expect(cols).not.toContain('device_token')
    expect(cols).not.toContain('pairing_code')
    expect(cols).not.toContain('*')
  })

  it('are what the devices page and getDevices select, not *', () => {
    for (const file of ['app/(dashboard)/devices/page.tsx', 'app/(dashboard)/devices/actions.ts']) {
      const text = src(file)
      expect(text, file).not.toMatch(/from\('device_links'\)\s*\.select\('\*'\)/)
      expect(text, file).toContain('.select(DEVICE_LIST_COLUMNS)')
    }
  })
})
