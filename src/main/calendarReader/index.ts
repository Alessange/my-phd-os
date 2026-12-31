import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { app } from 'electron'
import { z } from 'zod'
import { AppError } from '@shared/errors'
import { idSchema, isoInstantSchema, titleSchema } from '@shared/schemas/common'

const calendar = z.strictObject({
  id: idSchema,
  title: titleSchema,
  accountLabel: z.string().trim().min(1).max(100).optional(),
  account: z.enum([
    'Apple Calendar',
    'On My Mac',
    'Exchange',
    'iCloud',
    'Google',
    'CalDAV',
    'Subscribed',
    'Birthdays'
  ])
})

const https = z
  .url()
  .max(2000)
  .refine((value) => {
    const url = URL.parse(value)
    return url?.protocol === 'https:' && !url.username && !url.password
  })

const opaqueID = z.string().regex(/^[a-f0-9]{64}$/)

const day = z.iso.date()
const instant = z.iso.datetime({ precision: 3 })
const event = z
  .strictObject({
    id: opaqueID,
    meetingKey: opaqueID.optional(),
    free: z.boolean().optional(),
    calendarId: idSchema,
    sourceLabel: z.string().max(550).optional(),
    title: titleSchema,
    startAt: z.string(),
    endAt: z.string(),
    allDay: z.boolean(),
    location: z.string().max(1000).optional(),
    url: https.optional().catch(undefined),
    pending: z.boolean()
  })
  .refine(({ allDay, startAt, endAt }) => {
    const format = allDay ? day : instant
    return format.safeParse(startAt).success && format.safeParse(endAt).success && startAt < endAt
  })

const eventWindow = z.strictObject({
  events: z.array(event),
  missing: z.number().int().nonnegative()
})

const invalid = (): AppError =>
  new AppError('IO', 'Could not read Apple Calendar. Open Calendar and try again.')

function decode<T>(text: string, schema: z.ZodType<T>): T {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw invalid()
  }
  const problem = z.object({ error: z.string() }).safeParse(data)
  if (problem.success) {
    if (problem.data.error === 'permission')
      throw new AppError(
        'PERMISSION',
        'Allow My PhD OS full access in System Settings › Privacy & Security › Calendars. My PhD OS only reads your calendars.'
      )
    if (problem.data.error === 'missing')
      throw new AppError(
        'NOT_FOUND',
        'The selected calendars are unavailable. Choose calendars again.'
      )
    throw invalid()
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw invalid()
  return parsed.data
}

// Explicit connection is the only operation permitted to show an authorization prompt.
// Calendar IDs travel over stdin. Never return raw process errors, stderr or malformed payloads.
async function invoke<T>(
  mode: '--calendars' | '--events' | '--connect',
  schema: z.ZodType<T>,
  input?: object,
  signal?: AbortSignal
): Promise<T> {
  if (process.platform !== 'darwin')
    throw new AppError('NOT_IMPLEMENTED', 'Apple Calendar requires macOS.')
  const path = app.isPackaged
    ? join(process.resourcesPath, '..', 'Helpers', 'CalendarReader')
    : join(app.getAppPath(), 'out', 'calendarReader', 'CalendarReader')
  const text = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      path,
      [mode],
      {
        encoding: 'utf8',
        signal,
        timeout: mode === '--connect' ? 120_000 : 20_000,
        maxBuffer: 20 * 1024 * 1024
      },
      (error, stdout) => {
        if (error)
          return reject(
            error.killed
              ? new AppError('TIMEOUT', 'Apple Calendar took too long to respond. Try again.')
              : invalid()
          )
        resolve(stdout)
      }
    )
    child.stdin?.on('error', () => reject(invalid()))
    child.stdin?.end(input ? JSON.stringify(input) : undefined)
  })
  return decode(text, schema)
}

export function readCalendars(requestPermission = false): Promise<z.infer<typeof calendar>[]> {
  return requestPermission === true
    ? invoke('--connect', z.array(calendar))
    : invoke('--calendars', z.array(calendar.omit({ accountLabel: true })))
}

export async function readEvents(
  calendarIds: string[] | 'all',
  start: string,
  end: string,
  signal?: AbortSignal
): Promise<z.infer<typeof eventWindow>> {
  if (!calendarIds.length) return { events: [], missing: 0 }
  const ids = new Set(calendarIds === 'all' ? [] : calendarIds)
  const from = Date.parse(start)
  const to = Date.parse(end)
  // EventKit silently truncates predicates longer than four years. Reject such ranges here.
  if (
    !isoInstantSchema.safeParse(start).success ||
    !isoInstantSchema.safeParse(end).success ||
    !(from < to) ||
    to - from > 1461 * 86_400_000 ||
    (calendarIds !== 'all' && !z.array(idSchema).safeParse(calendarIds).success)
  ) {
    throw new AppError('VALIDATION', 'Choose calendars and a date range of up to four years.')
  }
  const rows = await invoke(
    '--events',
    eventWindow,
    {
      all: calendarIds === 'all' || undefined,
      calendarIds: [...ids],
      start: new Date(from).toISOString(),
      end: new Date(to).toISOString()
    },
    signal
  )
  if (
    calendarIds === 'all'
      ? rows.missing !== 0
      : rows.missing >= ids.size || rows.events.some((row) => !ids.has(row.calendarId))
  )
    throw invalid()
  return rows
}
