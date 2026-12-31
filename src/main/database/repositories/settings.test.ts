import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { updateSettingsInputSchema } from '@shared/schemas/settings'
import { changeBus } from '../changeBus'
import { closeDatabase, openDatabase } from '../connection'
import { runMigrations } from '../migrate'
import { getSettings, patchSettings, writeJsonSetting } from './settings'

let db: DatabaseSync
beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
})
afterEach(() => {
  changeBus.flush()
  closeDatabase(db)
})

it('persists and clears a monthly goal independently of focus length and older preferences', () => {
  writeJsonSetting(db, 'app', { theme: 'light' })
  expect(getSettings(db)).toMatchObject({ incomeGoal: null, focusBlockMinutes: 45 })
  const incomeGoal = { amountCents: Number.MAX_SAFE_INTEGER, currency: 'CNY' }
  patchSettings(db, { incomeGoal, focusBlockMinutes: 25 })
  patchSettings(db, { clock: '12h' })
  expect(getSettings(db)).toMatchObject({ incomeGoal, theme: 'light', focusBlockMinutes: 25 })
  patchSettings(db, { incomeGoal: null })
  expect(getSettings(db)).toMatchObject({ incomeGoal: null, focusBlockMinutes: 25 })
})

it('rejects unsafe amounts, unsupported currencies and invalid focus blocks at the IPC boundary', () => {
  for (const amountCents of [-1, 0, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      updateSettingsInputSchema.safeParse({ incomeGoal: { amountCents, currency: 'USD' } }).success
    ).toBe(false)
  }
  const bad = { incomeGoal: { amountCents: 5, currency: '???' }, focusBlockMinutes: 35 }
  expect(updateSettingsInputSchema.safeParse({ incomeGoal: bad.incomeGoal }).success).toBe(false)
  expect(updateSettingsInputSchema.safeParse({ focusBlockMinutes: 35 }).success).toBe(false)
  writeJsonSetting(db, 'app', { ...bad, clock: '12h' })
  expect(getSettings(db)).toMatchObject({ incomeGoal: null, focusBlockMinutes: 45, clock: '12h' })
})
