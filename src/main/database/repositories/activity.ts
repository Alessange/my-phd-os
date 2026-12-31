import type { DatabaseSync } from 'node:sqlite'
import { AppError } from '@shared/errors'
import type { CreateMoneyEntryInput } from '@shared/schemas/activity'
import type { FocusSession, MoneyEntry } from '@shared/types/activity'
import { changeBus } from '../changeBus'
import { newId, notFound, nowIso, num, optStr, prepared, str, type Row } from './shared'
import { getTodo } from './todos'

export const listMoneyEntries = (db: DatabaseSync): MoneyEntry[] =>
  prepared(db, 'SELECT * FROM money_entries ORDER BY date DESC, created_at DESC, rowid DESC')
    .all()
    .map((row) => ({
      id: str(row.id),
      kind: str(row.kind) as MoneyEntry['kind'],
      amountCents: num(row.amount_cents),
      currency: str(row.currency),
      date: str(row.date),
      note: str(row.note),
      createdAt: str(row.created_at)
    }))

export const createMoneyEntry = (db: DatabaseSync, input: CreateMoneyEntryInput): MoneyEntry => {
  const id = newId()
  const createdAt = nowIso()
  prepared(
    db,
    `INSERT INTO money_entries (id, kind, amount_cents, currency, date, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.kind, input.amountCents, input.currency, input.date, input.note, createdAt)
  changeBus.emit('moneyEntries')
  return { ...input, id, createdAt }
}

export const deleteMoneyEntry = (db: DatabaseSync, id: string): void => {
  const result = prepared(db, 'DELETE FROM money_entries WHERE id = ?').run(id)
  if (!result.changes) throw notFound('Money entry', id)
  changeBus.emit('moneyEntries')
}

const rowToSession = (row: Row): FocusSession => ({
  id: str(row.id),
  todoId: optStr(row.todo_id),
  title: str(row.title),
  startedAt: str(row.started_at),
  endedAt: optStr(row.ended_at)
})

export const listFocusSessions = (db: DatabaseSync): FocusSession[] =>
  prepared(
    db,
    'SELECT * FROM focus_sessions ORDER BY ended_at IS NULL DESC, started_at DESC, rowid DESC'
  )
    .all()
    .map(rowToSession)

export const startFocus = (db: DatabaseSync, todoId: string, startedAt: string): FocusSession => {
  const todo = getTodo(db, todoId)
  if (todo.completedAt) throw new AppError('VALIDATION', 'Reopen this to-do before starting focus.')
  if (prepared(db, 'SELECT 1 FROM focus_sessions WHERE ended_at IS NULL').get()) {
    throw new AppError('CONFLICT', 'Stop the running focus session before starting another.')
  }
  const id = newId()
  prepared(
    db,
    'INSERT INTO focus_sessions (id, todo_id, title, started_at) VALUES (?, ?, ?, ?)'
  ).run(id, todoId, todo.title, startedAt)
  changeBus.emit('focusSessions')
  return { id, todoId, title: todo.title, startedAt }
}

export const stopFocus = (db: DatabaseSync, id: string, now: string): FocusSession => {
  const session = prepared(db, 'SELECT * FROM focus_sessions WHERE id = ?').get(id)
  if (!session) throw notFound('Focus session', id)
  if (session.ended_at !== null) return rowToSession(session)
  // A system clock correction must not create a negative duration.
  const endedAt = now < str(session.started_at) ? str(session.started_at) : now
  prepared(db, 'UPDATE focus_sessions SET ended_at = ? WHERE id = ?').run(endedAt, id)
  changeBus.emit('focusSessions')
  return { ...rowToSession(session), endedAt }
}

export const deleteFocusSession = (db: DatabaseSync, id: string): void => {
  const result = prepared(db, 'DELETE FROM focus_sessions WHERE id = ?').run(id)
  if (!result.changes) throw notFound('Focus session', id)
  changeBus.emit('focusSessions')
}
