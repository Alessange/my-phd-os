import type { DatabaseSync } from 'node:sqlite'
import type { CreateTodoInput, UpdateTodoInput } from '@shared/schemas/todo'
import type { Todo } from '@shared/types/todo'
import { changeBus } from '../changeBus'
import { getMilestone } from './milestones'
import {
  bool,
  buildSet,
  newId,
  notFound,
  nowIso,
  optStr,
  orNull,
  prepared,
  str,
  toInt,
  type Row
} from './shared'

const COLUMNS =
  'id, title, due_date, linked_milestone_id, income_related, completed_at, created_at, updated_at'

const rowToTodo = (row: Row): Todo => ({
  id: str(row.id),
  title: str(row.title),
  dueDate: optStr(row.due_date),
  linkedMilestoneId: optStr(row.linked_milestone_id),
  ...(bool(row.income_related) && { incomeRelated: true }),
  completedAt: optStr(row.completed_at),
  createdAt: str(row.created_at),
  updatedAt: str(row.updated_at)
})

/** Open tasks in due order, then the most recently completed tasks. */
export const listTodos = (db: DatabaseSync): Todo[] =>
  prepared(
    db,
    `SELECT ${COLUMNS} FROM todos
     ORDER BY completed_at DESC NULLS FIRST, due_date NULLS LAST, created_at DESC, rowid DESC`
  )
    .all()
    .map(rowToTodo)

export const getTodo = (db: DatabaseSync, id: string): Todo => {
  const row = prepared(db, `SELECT ${COLUMNS} FROM todos WHERE id = ?`).get(id)
  if (!row) throw notFound('To-do', id)
  return rowToTodo(row)
}

export const createTodo = (db: DatabaseSync, input: CreateTodoInput): Todo => {
  if (input.linkedMilestoneId !== undefined) getMilestone(db, input.linkedMilestoneId)
  const id = newId()
  const now = nowIso()
  prepared(db, `INSERT INTO todos (${COLUMNS}) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`).run(
    id,
    input.title,
    orNull(input.dueDate),
    orNull(input.linkedMilestoneId),
    toInt(input.incomeRelated),
    now,
    now
  )
  changeBus.emit('todos')
  return getTodo(db, id)
}

export const updateTodo = (db: DatabaseSync, input: UpdateTodoInput): Todo => {
  const todo = getTodo(db, input.id)
  if (input.linkedMilestoneId != null) getMilestone(db, input.linkedMilestoneId)
  const now = nowIso()
  const { clause, values } = buildSet({
    title: input.title,
    due_date: input.dueDate,
    linked_milestone_id: input.linkedMilestoneId,
    income_related: input.incomeRelated === undefined ? undefined : toInt(input.incomeRelated),
    completed_at:
      input.completed === undefined
        ? undefined
        : input.completed
          ? (todo.completedAt ?? now)
          : null,
    updated_at: now
  })
  prepared(db, `UPDATE todos SET ${clause} WHERE id = ?`).run(...values, input.id)
  changeBus.emit('todos')
  return getTodo(db, input.id)
}

export const deleteTodo = (db: DatabaseSync, id: string): void => {
  const result = prepared(db, 'DELETE FROM todos WHERE id = ?').run(id)
  if (!result.changes) throw notFound('To-do', id)
  changeBus.emit('todos')
}
