// @vitest-environment jsdom
/** The Labs switch as a screen reads it: unknown until the database answered, so that a header is not built twice (#481). */
import { act, createElement, useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'

const state = vi.hoisted(() => ({ answer: async () => true as boolean }))

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('expo-router', async () => {
  const { useEffect: effect } = await import('react')
  return { useFocusEffect: (run: () => () => void) => effect(run, [run]) }
})
vi.mock('../components/grocery/krogerRuntime', () => ({ krogerStorage: {} }))
vi.mock('../lib/db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../lib/grocery/kroger/labs', () => ({ isKrogerLabsOn: () => state.answer() }))
vi.mock('../lib/grocery/kroger/store', () => ({ getSavedStore: async () => null }))
vi.mock('../lib/logger', () => ({ logError: () => undefined }))

const { useKrogerLabs } = await import('./useKrogerLabs')

async function read() {
  const seen: (boolean | undefined)[] = []
  function Probe() {
    const on = useKrogerLabs()
    useEffect(() => void seen.push(on), [on])
    return null
  }
  const m = mount(createElement(Probe))
  await act(async () => new Promise((r) => setTimeout(r, 0)))
  m.unmount()
  return seen
}

beforeEach(() => {
  state.answer = async () => true
})

describe('useKrogerLabs', () => {
  it.each([true, false])('is unknown at first, then what is stored (%s)', async (on) => {
    state.answer = async () => on
    expect(await read()).toEqual([undefined, on])
  })

  it('counts a switch that cannot be read as off, so that no screen waits for ever', async () => {
    state.answer = async () => Promise.reject(new Error('no database'))
    expect(await read()).toEqual([undefined, false])
  })
})
