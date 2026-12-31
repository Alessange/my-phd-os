import { execFile } from 'node:child_process'
import { z } from 'zod'
import { AppError, isAppError } from '@shared/errors'

const listSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  account: z.string(),
  isDefault: z.boolean()
})

interface ReminderRef {
  listId: string
  marker: string
  existingId: string
}

interface ReminderInput extends Omit<ReminderRef, 'existingId'> {
  title: string
  at: string
  existingId?: string
}

// Static JavaScript for Automation, using the properties in Reminders.sdef. Only JSON
// crosses the anonymous stdin pipe. Titles and list IDs never enter argv or source code.
const SCRIPT = `
function run() {
  ObjC.import('Foundation')
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding))
  const input = JSON.parse(text)
  return JSON.stringify(perform(Application('/System/Applications/Reminders.app'), input))
}

function perform(app, input) {
  if (input.action === 'lists') {
    const rows = []
    for (const account of app.accounts()) {
      const name = account.name()
      for (const list of account.lists()) {
        rows.push({ id: list.id(), name: list.name(), account: name, isDefault: false })
      }
    }
    const preferred = rows.length && app.defaultList()
    if (preferred) {
      const id = preferred.id()
      for (const row of rows) row.isDefault = row.id === id
    }
    return rows
  }

  const list = app.lists.byId(input.listId)
  let item = input.existingId && app.reminders.byId(input.existingId)
  if (item && !item.exists()) item = null
  if (!item && input.action === 'complete') return true
  if (!list.exists()) return 'missingList'

  // An earlier create may have succeeded even if the response never reached the app.
  // A marker is unique to the task. Check across lists, even if the user chose
  // a different list for the retry. An old, completed alert elsewhere is harmless.
  if (!item) {
    const found = app.reminders.whose({ body: input.marker })()
    const active = found.filter(candidate => !candidate.completed())
    const matches = active.length ? active : found.filter(candidate => candidate.container().id() === input.listId)
    if (matches.length > 1) return 'conflict'
    item = matches[0]
  }
  if (item && (item.body() !== input.marker || item.container().id() !== input.listId)) {
    return 'conflict'
  }
  if (input.action === 'complete') {
    item.completed = true
    return true
  }
  const at = new Date(input.at)
  if (item) {
    item.completed = false
    item.name = input.title
    item.dueDate = at
    item.remindMeDate = at
  } else {
    item = app.Reminder({ name: input.title, body: input.marker, dueDate: at, remindMeDate: at })
    list.reminders.push(item)
  }
  return item.id()
}
`

const ioError = (): AppError =>
  new AppError('IO', 'Could not reach Apple Reminders. Open Reminders and try again.')

// Native errors may contain a title or other personal data. Only report known causes.
function automationError(killed: boolean, stderr: string): AppError {
  if (killed || stderr.includes('-1712')) {
    return new AppError('TIMEOUT', 'Apple Reminders took too long. Check Reminders and try again.')
  }
  if (/-1743|-1744|-10004|not authorized|not permitted/i.test(stderr)) {
    return new AppError(
      'PERMISSION',
      'Allow My PhD OS to control Reminders in System Settings › Privacy & Security › Automation.'
    )
  }
  return ioError()
}

async function invoke<T>(request: object, schema: z.ZodType<T>): Promise<T> {
  if (process.platform !== 'darwin') {
    throw new AppError('NOT_IMPLEMENTED', 'Apple Reminders is available only on macOS.')
  }

  let value: unknown
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', SCRIPT],
        { encoding: 'utf8', timeout: 30_000 },
        (error, stdout, stderr) => {
          if (error) reject(automationError(Boolean(error.killed), stderr))
          else resolve(stdout)
        }
      )
      if (!child.stdin) return reject(ioError())
      child.stdin.on('error', () => reject(ioError()))
      child.stdin.end(JSON.stringify(request))
    })
    value = JSON.parse(output)
  } catch (error) {
    throw isAppError(error) ? error : ioError()
  }

  if (value === 'missingList') {
    throw new AppError(
      'NOT_FOUND',
      'This Reminders list is unavailable. Check your account and list.'
    )
  }
  if (value === 'conflict') {
    throw new AppError(
      'CONFLICT',
      'The linked reminder was moved, changed or duplicated. Check Apple Reminders before trying again.'
    )
  }
  const result = schema.safeParse(value)
  if (!result.success) throw ioError()
  return result.data
}

// Keep the lookup and creation in a single write sequence even on a rapid double-click.
let pending = Promise.resolve()
function write<T>(request: object, schema: z.ZodType<T>): Promise<T> {
  const result = pending.then(() => invoke(request, schema))
  pending = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

export async function listAppleLists(): Promise<z.infer<typeof listSchema>[]> {
  return invoke({ action: 'lists' }, z.array(listSchema))
}

export async function saveAppleReminder(input: ReminderInput): Promise<string> {
  if (
    !input.marker.trim() ||
    !input.listId ||
    !input.title.trim() ||
    !z.iso.datetime().safeParse(input.at).success
  ) {
    throw new AppError('VALIDATION', 'Choose a reminder list, title and valid reminder time.')
  }
  return write({ ...input, action: 'save' }, z.string().min(1))
}

export async function completeAppleReminder(input: ReminderRef): Promise<void> {
  if (!input.marker.trim() || !input.listId || !input.existingId) {
    throw new AppError('VALIDATION', 'The linked reminder is missing its identifier.')
  }
  await write({ ...input, action: 'complete' }, z.literal(true))
}
