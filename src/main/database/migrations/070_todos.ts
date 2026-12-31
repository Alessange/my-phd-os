import type { Migration } from './types'

export const todosMigration: Migration = {
  version: 70,
  name: 'todos',
  sql: `
CREATE TABLE todos (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT,
  linked_milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_todos_linked_milestone ON todos(linked_milestone_id);
`
}
