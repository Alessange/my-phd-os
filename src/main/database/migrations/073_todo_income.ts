import type { Migration } from './types'

export const todoIncomeMigration: Migration = {
  version: 73,
  name: 'todo_income',
  sql: `
ALTER TABLE todos ADD COLUMN income_related INTEGER NOT NULL DEFAULT 0
  CHECK (income_related IN (0, 1));
`
}
