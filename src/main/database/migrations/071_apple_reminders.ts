import type { Migration } from './types'

/**
 * Local ownership markers are reserved before contacting Apple. An unset remind_at means a
 * retryable reservation, never a confirmed reminder. Deleting local data only detaches the link.
 */
export const appleRemindersMigration: Migration = {
  version: 71,
  name: 'apple_reminders',
  sql: `
CREATE TABLE apple_reminders (
  kind TEXT NOT NULL CHECK (kind IN ('todo', 'personal', 'conference')),
  source_id TEXT NOT NULL,
  marker TEXT NOT NULL UNIQUE,
  apple_id TEXT,
  list_id TEXT,
  remind_at TEXT,
  source_date TEXT,
  PRIMARY KEY (kind, source_id)
);

CREATE TRIGGER detach_todo_reminder AFTER DELETE ON todos
BEGIN
  DELETE FROM apple_reminders WHERE kind = 'todo' AND source_id = OLD.id;
END;
CREATE TRIGGER detach_personal_reminder AFTER DELETE ON personal_deadlines
BEGIN
  DELETE FROM apple_reminders WHERE kind = 'personal' AND source_id = OLD.id;
END;
CREATE TRIGGER detach_conference_reminder AFTER DELETE ON followed_conferences
BEGIN
  DELETE FROM apple_reminders WHERE kind = 'conference' AND source_id = OLD.conference_deadline_id;
END;
`
}
