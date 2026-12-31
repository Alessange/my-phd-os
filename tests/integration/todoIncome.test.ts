import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../src/main/database/connection'
import { runMigrations } from '../../src/main/database/migrate'
import { migrations } from '../../src/main/database/migrations'
import {
  createTodo,
  getTodo,
  listTodos,
  updateTodo
} from '../../src/main/database/repositories/todos'
import { applyBackup, collectBackup, currentSchemaVersion } from '../../src/main/filesystem/backup'
import { validateBackup } from '../../src/shared/backup/validate'
import { createTodoInputSchema, updateTodoInputSchema } from '../../src/shared/schemas/todo'

const meta = { appVersion: '0.3.0', exportedAt: '2028-01-10T12:00:00.000Z' }
let db: DatabaseSync

beforeEach(() => {
  db = openDatabase(':memory:')
})
afterEach(() => closeDatabase(db))

describe('explicit income-related to-dos', () => {
  it('preserves v72 records and defaults old tasks to untagged for upgrade and Replace', () => {
    runMigrations(
      db,
      migrations.filter((m) => m.version <= 72)
    )
    db.prepare(
      'INSERT INTO todos (id, title, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run('old', 'Income report', '2028-01-12', meta.exportedAt, meta.exportedAt)
    const legacy = collectBackup(db, meta)
    expect(legacy.schemaVersion).toBe(72)
    expect(legacy.tables.todos![0]).not.toHaveProperty('income_related')
    expect(runMigrations(db).applied).toContain(73)
    expect(runMigrations(db).applied).toEqual([])
    const original = getTodo(db, 'old')
    expect(original).not.toHaveProperty('incomeRelated')
    expect(original).toMatchObject({ dueDate: '2028-01-12', title: 'Income report' })

    const read = validateBackup(legacy, currentSchemaVersion(db))
    if (!read.ok) throw new Error(read.message)
    updateTodo(db, { id: 'old', incomeRelated: true })
    applyBackup(db, read.backup, 'merge')
    expect(getTodo(db, 'old').incomeRelated).toBe(true)
    expect(applyBackup(db, read.backup, 'replace').todos).toBe(1)
    expect(listTodos(db)).toEqual([original])
    expect(getTodo(db, 'old')).not.toHaveProperty('incomeRelated')
    expect(() => db.exec('UPDATE todos SET income_related = 2')).toThrow()
  })

  it('adds and removes the flag explicitly and preserves it across unrelated updates', () => {
    runMigrations(db)
    const input = createTodoInputSchema.parse({ title: 'Make a call', incomeRelated: true })
    const task = createTodo(db, input)
    expect(task.incomeRelated).toBe(true)
    const { id } = task
    expect(updateTodo(db, { id, completed: true }).incomeRelated).toBe(true)
    expect(updateTodo(db, { id, dueDate: '2028-01-11', completed: false }).incomeRelated).toBe(true)
    const removed = updateTodo(db, updateTodoInputSchema.parse({ id, incomeRelated: false }))
    expect(removed).not.toHaveProperty('incomeRelated')
    expect(
      updateTodo(db, updateTodoInputSchema.parse({ id, incomeRelated: true })).incomeRelated
    ).toBe(true)
    expect(createTodo(db, { title: 'Sell tickets', incomeRelated: false })).not.toHaveProperty(
      'incomeRelated'
    )
    expect(updateTodoInputSchema.safeParse({ id, incomeRelated: 'true' }).success).toBe(false)
    expect(createTodoInputSchema.safeParse({ title: 'Test', incomeRelated: 1 }).success).toBe(false)
  })

  it('round-trips tagged and untagged rows and rejects missing or invalid flags in v73', () => {
    runMigrations(db)
    const tagged = createTodo(db, { title: 'Call', incomeRelated: true })
    const other = createTodo(db, { title: 'Invoice' })
    const backup = collectBackup(db, meta)
    const version = currentSchemaVersion(db)
    const read = validateBackup(backup, version)
    if (!read.ok) throw new Error(read.message)
    updateTodo(db, { id: tagged.id, incomeRelated: false })
    updateTodo(db, { id: other.id, incomeRelated: true })
    applyBackup(db, read.backup, 'merge')
    expect(getTodo(db, other.id)).not.toHaveProperty('incomeRelated')
    expect(getTodo(db, tagged.id)).toEqual(tagged)
    applyBackup(db, read.backup, 'replace')
    expect(getTodo(db, tagged.id)).toEqual(tagged)
    expect(getTodo(db, other.id)).toEqual(other)
    const row = backup.tables.todos![0]
    for (const invalid of [2, -1, null, '1']) {
      row.income_related = invalid
      expect(validateBackup(backup, version)).toMatchObject({ ok: false, code: 'INVALID_BACKUP' })
    }
    delete row.income_related
    expect(validateBackup(backup, version)).toMatchObject({ ok: false, code: 'INVALID_BACKUP' })
  })
})
