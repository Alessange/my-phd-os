import { z } from 'zod'
import type { AppErrorCode } from '../types/common'
import { createMoneyEntryInputSchema } from '../schemas/activity'
import { idSchema, isoDateSchema, isoInstantSchema, titleSchema } from '../schemas/common'
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  isBackupTableName,
  type BackupFile,
  type BackupRow
} from './format'

const cellSchema = z.union([z.string(), z.number(), z.null()])
const rowSchema = z.record(z.string().min(1).max(200), cellSchema)

// Backups contain SQLite rows, so the camel-case IPC schemas cannot be applied directly here.
const legacyTodoRow = z.strictObject({
  id: idSchema,
  title: titleSchema,
  due_date: isoDateSchema.nullable(),
  linked_milestone_id: idSchema.nullable().optional(),
  completed_at: isoInstantSchema.nullable(),
  created_at: isoInstantSchema,
  updated_at: isoInstantSchema
})
// Leave the column absent on legacy rows so Merge preserves an existing local tag.
// On Replace, SQLite supplies the default for every restored task.
const legacyTodoRowsSchema = z.array(legacyTodoRow)
const todoRowsSchema = z.array(legacyTodoRow.extend({ income_related: z.literal([0, 1]) }))

const money = createMoneyEntryInputSchema.shape
const moneyRowsSchema = z.array(
  z.strictObject({
    id: idSchema,
    kind: money.kind,
    amount_cents: money.amountCents,
    currency: money.currency,
    date: money.date,
    note: money.note,
    created_at: isoInstantSchema
  })
)

// Local focus timestamps use millisecond UTC precision for exact SQL ordering.
const focusInstant = z.iso.datetime({ precision: 3 })
const focusRowsSchema = z
  .array(
    z
      .strictObject({
        id: idSchema,
        todo_id: idSchema.nullable(),
        title: titleSchema,
        started_at: focusInstant,
        ended_at: focusInstant.nullable()
      })
      .refine((row) =>
        row.ended_at === null ? row.todo_id !== null : row.ended_at >= row.started_at
      )
  )
  .refine((rows) => rows.filter((row) => row.ended_at === null).length <= 1)

const tableSchemas = {
  todos: todoRowsSchema,
  money_entries: moneyRowsSchema,
  focus_sessions: focusRowsSchema
}

const envelopeSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.number().int().positive(),
  schemaVersion: z.number().int().positive(),
  appVersion: z.string().max(100),
  exportedAt: isoInstantSchema,
  tables: z.record(z.string(), z.array(rowSchema))
})

export type BackupValidation =
  | { ok: true; backup: BackupFile; warnings: string[] }
  | {
      ok: false
      code: Extract<AppErrorCode, 'INVALID_BACKUP' | 'UNSUPPORTED_BACKUP_VERSION'>
      message: string
    }

/**
 * Validates parsed JSON as a backup before anything touches the database (spec §17: every import
 * shows a preview first). Rejects foreign files and newer formats or schemas; tolerates older
 * schemas (missing columns take defaults) and ignores unknown tables, both reported as warnings.
 */
export const validateBackup = (raw: unknown, currentSchemaVersion: number): BackupValidation => {
  const parsed = envelopeSchema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const where = first?.path.length ? ` (${first.path.join('.')})` : ''
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: `This file is not a My PhD OS backup${where}: ${first?.message ?? 'unexpected shape'}`
    }
  }
  const { formatVersion, schemaVersion } = parsed.data
  if (formatVersion !== BACKUP_FORMAT_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_BACKUP_VERSION',
      message: `Backup format v${formatVersion} is not supported by this version (expects v${BACKUP_FORMAT_VERSION})`
    }
  }
  if (schemaVersion > currentSchemaVersion) {
    return {
      ok: false,
      code: 'UNSUPPORTED_BACKUP_VERSION',
      message: `This backup was written by a newer version of the app (database schema ${schemaVersion}, this app has ${currentSchemaVersion}). Update the app to import it.`
    }
  }

  const warnings: string[] = []
  const tables: BackupFile['tables'] = {}
  for (const [name, rows] of Object.entries(parsed.data.tables)) {
    if (name === 'todos' || name === 'money_entries' || name === 'focus_sessions') {
      const schema =
        name === 'todos' && schemaVersion < 73 ? legacyTodoRowsSchema : tableSchemas[name]
      const result = schema.safeParse(rows)
      if (!result.success) {
        const field = [name, ...result.error.issues[0].path].join('.')
        return { ok: false, code: 'INVALID_BACKUP', message: `Invalid backup data (${field})` }
      }
      tables[name] = result.data
    } else if (isBackupTableName(name)) tables[name] = rows as BackupRow[]
    else warnings.push(`Ignored unknown table "${name}" (${rows.length} rows)`)
  }
  if (!Object.keys(tables).length) {
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: 'This backup contains no recognized data tables.'
    }
  }
  if (schemaVersion < currentSchemaVersion) {
    warnings.push(
      `Backup from an older database version (${schemaVersion} < ${currentSchemaVersion}); fields added since then take their defaults`
    )
  }
  return { ok: true, backup: { ...parsed.data, format: BACKUP_FORMAT, tables }, warnings }
}
