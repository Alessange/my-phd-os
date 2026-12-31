import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countsOf } from '../../src/shared/backup/format'
import { validateBackup } from '../../src/shared/backup/validate'
import { channels } from '../../src/shared/ipc/contract'
import { changeBus } from '../../src/main/database/changeBus'
import { closeDatabase, openDatabase } from '../../src/main/database/connection'
import { runMigrations } from '../../src/main/database/migrate'
import { clearAllUserData, dataCounts } from '../../src/main/database/repositories/maintenance'
import { createTodo, deleteTodo, updateTodo } from '../../src/main/database/repositories/todos'
import { applyBackup, collectBackup, currentSchemaVersion } from '../../src/main/filesystem/backup'
import { activityHandlers as api } from '../../src/main/ipc/handlers/activity'
import type { HandlerContext } from '../../src/main/ipc/registry'

const start = '2026-08-31T23:55:00.000Z'
const end = '2026-09-01T00:25:00.000Z'
const expense = {
  kind: 'expense',
  amountCents: 425,
  currency: 'CAD',
  date: '2026-08-30',
  note: 'Coffee'
} as const
const meta = { appVersion: '0.2.0', exportedAt: end }
let now: string
let db: DatabaseSync
let ctx: HandlerContext

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  now = start
  ctx = { db, now: () => now } as HandlerContext
})

afterEach(() => {
  changeBus.flush()
  closeDatabase(db)
})

describe('money', () => {
  it('requires safe positive integer cents, supported currencies and real dates', () => {
    const schema = channels['money:create'].request
    expect(schema.parse({ ...expense, note: '   ' }).note).toBe('')
    expect(schema.parse({ ...expense, note: '  Rent  ' }).note).toBe('Rent')
    for (const patch of [
      { kind: 'transfer' },
      { amountCents: -1 },
      { amountCents: 0 },
      { amountCents: 1.23 },
      { amountCents: Number.MAX_SAFE_INTEGER + 1 },
      { amountCents: '425' },
      { currency: 'JPY' },
      { date: '2026-02-29' },
      { note: 'x'.repeat(201) }
    ])
      expect(schema.safeParse({ ...expense, ...patch }).success).toBe(false)
  })

  it('keeps currencies and calendar days separate and returns newest days first', () => {
    const income = api['money:create'](
      {
        ...expense,
        kind: 'income',
        currency: 'CNY',
        date: '2026-09-01',
        amountCents: Number.MAX_SAFE_INTEGER
      },
      ctx
    )
    const coffee = api['money:create'](expense, ctx)
    expect(api['money:list'](undefined, ctx)).toEqual([income, coffee])
    expect(dataCounts(db).moneyEntries).toBe(2)
    expect(changeBus.pendingEntities).toContain('moneyEntries')
    expect(api['money:delete']({ id: income.id }, ctx)).toEqual({ ok: true })
    expect(api['money:list'](undefined, ctx)).toEqual([coffee])
    expect(() => api['money:delete']({ id: income.id }, ctx)).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND' })
    )
  })
})

describe('focus', () => {
  it('uses device timestamps and one running session, keeping the original title and stop time', () => {
    const { id: todoId } = createTodo(db, { title: 'Draft introduction' })
    const other = createTodo(db, { title: 'Read papers' })
    const first = api['focus:start']({ todoId }, ctx)
    expect(first.startedAt).toBe(start)
    expect(() => api['focus:start']({ todoId: other.id }, ctx)).toThrowError(
      expect.objectContaining({ code: 'CONFLICT' })
    )
    updateTodo(db, { id: todoId, title: 'Edit introduction' })
    now = end
    const done = api['focus:stop']({ id: first.id }, ctx)
    expect(done).toMatchObject({ title: 'Draft introduction', endedAt: end })
    now = '2026-09-02T01:20:00.000Z'
    expect(api['focus:stop']({ id: first.id }, ctx)).toEqual(done)
    const second = api['focus:start']({ todoId: other.id }, ctx)
    expect(api['focus:list'](undefined, ctx)).toEqual([second, done])
    expect(changeBus.pendingEntities).toContain('focusSessions')
    expect(api['focus:delete']({ id: done.id }, ctx)).toEqual({ ok: true })
    expect(api['focus:list'](undefined, ctx)).toEqual([second])
    expect(() => api['focus:delete']({ id: done.id }, ctx)).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND' })
    )
  })

  it('ends focus on completion or deletion, preserving every historical session', () => {
    const { id: todoId } = createTodo(db, { title: 'Revise paper' })
    const first = api['focus:start']({ todoId }, ctx)
    const completed = updateTodo(db, { id: todoId, completed: true })
    expect(api['focus:list'](undefined, ctx)[0].endedAt).toBe(completed.completedAt)
    expect(() => api['focus:start']({ todoId }, ctx)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION' })
    )
    updateTodo(db, { id: todoId, completed: false })
    const second = api['focus:start']({ todoId }, ctx)
    deleteTodo(db, todoId)
    const history = api['focus:list'](undefined, ctx)
    expect(history.map((row) => row.id)).toEqual([second.id, first.id])
    expect(history.every((row) => !row.todoId && row.endedAt && row.title === 'Revise paper')).toBe(
      true
    )
  })
})

describe('activity backups', () => {
  it('round-trips both entities, including active sessions, and clears both on reset', () => {
    const { id: todoId } = createTodo(db, { title: 'Complete experiment' })
    const active = api['focus:start']({ todoId }, ctx)
    const money = api['money:create'](expense, ctx)
    const file = collectBackup(db, meta)
    expect(countsOf(file)).toMatchObject({ focusSessions: 1, moneyEntries: 1 })
    const preview = validateBackup(file, currentSchemaVersion(db))
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    clearAllUserData(db)
    expect(dataCounts(db)).toMatchObject({ focusSessions: 0, moneyEntries: 0 })
    applyBackup(db, preview.backup, 'replace')
    expect(api['focus:list'](undefined, ctx)).toEqual([active])
    expect(api['money:list'](undefined, ctx)).toEqual([money])
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('rejects invalid amounts, backwards times and concurrent timers before import', () => {
    const { id: todoId } = createTodo(db, { title: 'Check data' })
    api['focus:start']({ todoId }, ctx)
    api['money:create'](expense, ctx)
    const file = collectBackup(db, meta)
    const invalid = (tables: typeof file.tables): void => {
      expect(validateBackup({ ...file, tables }, currentSchemaVersion(db))).toMatchObject({
        ok: false,
        code: 'INVALID_BACKUP'
      })
    }
    const focus = file.tables.focus_sessions![0]
    invalid({ money_entries: [{ ...file.tables.money_entries![0], amount_cents: 2.1 }] })
    invalid({ focus_sessions: [{ ...focus, started_at: end, ended_at: start }] })
    invalid({ focus_sessions: [focus, { ...focus, id: 'duplicate' }] })
    invalid({ focus_sessions: [{ ...focus, todo_id: null }] })
  })

  it('merges the previous timer stop before its successor regardless of backup row order', () => {
    const { id: todoId } = createTodo(db, { title: 'Task' })
    const first = api['focus:start']({ todoId }, ctx)
    const earlier = collectBackup(db, meta)
    now = end
    const done = api['focus:stop']({ id: first.id }, ctx)
    const second = api['focus:start']({ todoId }, ctx)
    const later = collectBackup(db, meta)
    later.tables.focus_sessions!.reverse()
    applyBackup(db, earlier, 'replace')
    applyBackup(db, later, 'merge')
    expect(api['focus:list'](undefined, ctx)).toEqual([second, done])
  })

  it('rolls back a merge that would start a conflicting timer', () => {
    const one = createTodo(db, { title: 'Work' })
    api['focus:start']({ todoId: one.id }, ctx)
    const file = collectBackup(db, meta)
    clearAllUserData(db)
    const local = createTodo(db, { title: 'Keep this' })
    const active = api['focus:start']({ todoId: local.id }, ctx)
    expect(() => applyBackup(db, file, 'merge')).toThrowError(
      expect.objectContaining({ code: 'INVALID_BACKUP' })
    )
    expect(api['focus:list'](undefined, ctx)).toEqual([active])
    expect(dataCounts(db).todos).toBe(1)
  })
})
