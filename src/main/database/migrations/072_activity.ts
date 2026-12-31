import type { Migration } from './types'

export const activityMigration: Migration = {
  version: 72,
  name: 'activity',
  sql: `
CREATE TABLE money_entries (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
  currency TEXT NOT NULL CHECK (currency IN ('USD', 'CAD', 'EUR', 'GBP', 'CNY')),
  date TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE focus_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  todo_id TEXT REFERENCES todos(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  CHECK (ended_at IS NOT NULL OR todo_id IS NOT NULL),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX idx_focus_sessions_todo ON focus_sessions(todo_id);
CREATE UNIQUE INDEX idx_focus_one_active ON focus_sessions((1)) WHERE ended_at IS NULL;

-- Keep these transitions atomic even for bulk imports. Never delete history with a task.
CREATE TRIGGER check_focus_todo BEFORE INSERT ON focus_sessions
WHEN NEW.ended_at IS NULL AND NOT EXISTS (
  SELECT 1 FROM todos WHERE id = NEW.todo_id AND completed_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'An active focus session needs an open to-do');
END;

CREATE TRIGGER stop_focus_on_completion AFTER UPDATE OF completed_at ON todos
WHEN NEW.completed_at IS NOT NULL
BEGIN
  UPDATE focus_sessions SET ended_at = max(started_at, NEW.completed_at)
  WHERE todo_id = NEW.id AND ended_at IS NULL;
END;
CREATE TRIGGER stop_focus_on_delete BEFORE DELETE ON todos
BEGIN
  UPDATE focus_sessions SET ended_at = max(started_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  WHERE todo_id = OLD.id AND ended_at IS NULL;
END;
`
}
