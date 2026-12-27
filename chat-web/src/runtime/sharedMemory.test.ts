import { it, expect } from 'vitest'
import { MEMORY_KEY, readMemory, recallNotes, saveMemory } from './sharedMemory'
import { PreferenceWrites } from '../storage/preferences'

it('never promotes notes to a stage, and rejects malformed or ambiguous triggers', () => {
  const memory = { enabled: true, notes: [{ body: 'seed', keywords: 'sun' }] }
  expect(recallNotes(memory, 'sun', true)).toBe('')
  expect(recallNotes(memory, 'sUn', false)).toContain('seed')
  let raw = JSON.stringify({ ...memory, enabled: 'true' })
  const prefs = new PreferenceWrites(() => ({ getItem: () => raw, removeItem() {}, setItem(key, value) {
    expect(key).toBe(MEMORY_KEY)
    raw = value
  } }))
  const empty = readMemory(prefs)
  expect(empty).toEqual({ enabled: false, notes: [] })
  expect(saveMemory(prefs, empty, { ...memory, notes: [{ body: 'seed', keywords: ',、' }] })).toBe(false)
  expect(saveMemory(prefs, empty, memory)).toBe(false)
  raw = JSON.stringify(empty)
  expect(saveMemory(prefs, empty, memory)).toBe(true)
  expect(readMemory(prefs)).toEqual(memory)
})

it('refuses to transfer an enabled preference across a restore when device storage cannot be checked', async () => {
  const { readForRestore } = await import('./sharedMemory')
  const prefs = new PreferenceWrites(() => { throw Error('read failed') })
  expect(() => readForRestore(prefs)).toThrow()
  expect(readMemory(prefs).enabled).toBe(false)
})
