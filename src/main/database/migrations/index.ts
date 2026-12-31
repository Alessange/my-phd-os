import { initialMigration } from './001_initial'
import { todosMigration } from './070_todos'
import { appleRemindersMigration } from './071_apple_reminders'
import { activityMigration } from './072_activity'
import { todoIncomeMigration } from './073_todo_income'
import type { Migration } from './types'

export type { Migration } from './types'

/** All migrations, in the order they are applied. Feature ranges: see ARCHITECTURE §3. */
export const migrations: readonly Migration[] = [
  initialMigration,
  todosMigration,
  appleRemindersMigration,
  activityMigration,
  todoIncomeMigration
]
