import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { completeAppleReminder, listAppleLists, saveAppleReminder } from '@main/reminders/apple'
import { AppError } from '@shared/errors'

type Done = (error: { killed?: boolean } | null, stdout: string, stderr: string) => void
const exec = vi.hoisted(() =>
  vi.fn<(path: string, args: string[], options: { timeout: number }, done: Done) => unknown>()
)
vi.mock('node:child_process', () => ({ execFile: exec }))

const input = {
  title: 'Finish “draft”\n${ignored} $(ignored) \\ ` "',
  at: '2027-11-07T09:30:00.000Z',
  marker: 'My PhD OS · unique marker',
  listId: 'cloud-list'
}

interface Row {
  id: string
  listId: string
  body: string
  name: string
  done: boolean
  dueDate: Date
  remindMeDate: Date
}

// Exercise the exact JXA script in a JS context with fake Foundation input and an
// in-memory Reminders dictionary. There is no native process or Automation prompt.
function fakeReminders(rows: Row[]): object {
  const lookup = (listId?: string): object => ({
    byId: (id: string) => {
      const row = rows.find((item) => item.id === id && (!listId || item.listId === listId))
      return row ? reminder(row) : { exists: () => false }
    },
    whose:
      ({ body }: { body: string }) =>
      () =>
        rows
          .filter((item) => item.body === body && (!listId || item.listId === listId))
          .map(reminder)
  })
  const list = (id: string): object => ({
    id: () => id,
    name: () => 'Work',
    exists: () => ['local-list', 'cloud-list'].includes(id),
    reminders: {
      ...lookup(id),
      push: (item: { row: Row; id: () => string }) => {
        item.row.listId = id
        rows.push(item.row)
        if (staleCreation)
          item.id = () => {
            throw new Error('stale specifier')
          }
      }
    }
  })
  const reminder = (row: Row): object => ({
    row,
    exists: () => true,
    id: () => row.id,
    container: () => list(row.listId),
    body: () => row.body,
    get completed(): () => boolean {
      return () => row.done
    },
    set completed(done: boolean) {
      row.done = done
    },
    set name(name: string) {
      row.name = name
    },
    get dueDate(): () => Date {
      return () => row.dueDate
    },
    get remindMeDate(): () => Date {
      return () => row.remindMeDate
    },
    set dueDate(date: Date) {
      row.dueDate = date
    },
    set remindMeDate(date: Date) {
      row.remindMeDate = date
    }
  })
  return {
    accounts: () => [
      { name: () => 'On My Mac', lists: () => [list('local-list')] },
      { name: () => 'iCloud', lists: () => [list('cloud-list')] }
    ],
    defaultList: () => list('cloud-list'),
    lists: { byId: list },
    reminders: lookup(),
    Reminder: (properties: Pick<Row, 'body' | 'name' | 'dueDate' | 'remindMeDate'>) =>
      reminder({ ...properties, id: 'generated-' + (rows.length + 1), listId: '', done: false })
  }
}

function stdin(end: (text: string) => void): object {
  return { stdin: { on: vi.fn(), end } }
}

const platform = (name: string): void => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: name } }))
}

let rows: Row[]
let staleCreation = false

beforeEach(() => {
  platform('darwin')
  rows = []
  staleCreation = false
  exec.mockReset().mockImplementation((_file, args, _options, done) =>
    stdin((data) => {
      const output = runInNewContext(args[3] + '\nrun()', {
        Application: () => fakeReminders(rows),
        ObjC: { import: () => undefined, unwrap: (value: string) => value },
        $: {
          NSFileHandle: { fileHandleWithStandardInput: { readDataToEndOfFile: data } },
          NSString: { alloc: { initWithDataEncoding: (value: string) => value } }
        }
      })
      done(null, output, '')
    })
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('Apple Reminders automation', () => {
  it('distinguishes same-named lists by account and marks the default', async () => {
    expect(await listAppleLists()).toEqual([
      { id: 'local-list', name: 'Work', account: 'On My Mac', isDefault: false },
      { id: 'cloud-list', name: 'Work', account: 'iCloud', isDefault: true }
    ])
    expect(rows).toHaveLength(0)
  })

  it('recovers a stale creation specifier by the marker in the chosen list', async () => {
    staleCreation = true
    await expect(saveAppleReminder(input)).resolves.toBe('generated-1')
    expect(rows).toHaveLength(1)
  })

  it('schedules one iCloud test, checks the readback and suppresses repeat clicks', async () => {
    vi.resetModules()
    const { testAppleReminder } = await import('@main/reminders/apple')
    const now = '2030-01-01T08:29:15.650Z'
    const at = '2030-01-01T08:31:15.000Z'
    await expect(testAppleReminder('local-list', now)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(rows).toHaveLength(0)
    const first = testAppleReminder(input.listId, now)
    const second = testAppleReminder(input.listId, now)
    await expect(second).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(first).resolves.toEqual({ at })
    await expect(testAppleReminder(input.listId, now)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ listId: input.listId, name: 'My PhD OS · Notification test' })
    expect(rows[0].dueDate.toISOString()).toBe(at)
    expect(rows[0].remindMeDate.toISOString()).toBe(at)
  })

  it('reports a failed readback without claiming that an iPhone notification was delivered', async () => {
    vi.resetModules()
    const { testAppleReminder } = await import('@main/reminders/apple')
    const now = '2031-01-01T08:30:00.000Z'
    exec.mockImplementationOnce((_file, _args, _options, done) =>
      stdin(() => done(null, JSON.stringify({ id: 'generated-1', due: now, at: now }), ''))
    )
    await expect(testAppleReminder(input.listId, now)).rejects.toMatchObject({ code: 'IO' })
    await expect(testAppleReminder(input.listId, now)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('sends exact alert and due instants through stdin and updates in place', async () => {
    const existingId = await saveAppleReminder(input)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: existingId,
      body: input.marker,
      listId: input.listId,
      name: input.title
    })
    expect(rows[0].dueDate.toISOString()).toBe(input.at)
    expect(rows[0].remindMeDate.toISOString()).toBe(input.at)

    const update = { ...input, title: 'New title', at: '2027-11-07T08:30:00.000Z', existingId }
    expect(await saveAppleReminder(update)).toBe(existingId)
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe(update.title)
    expect(rows[0].dueDate.toISOString()).toBe(update.at)
    expect(rows[0].remindMeDate.toISOString()).toBe(update.at)
    const [path, argv, options] = exec.mock.calls[0]
    expect(path).toBe('/usr/bin/osascript')
    expect(argv.slice(0, 3)).toEqual(['-l', 'JavaScript', '-e'])
    expect(argv).toEqual(exec.mock.calls[1][1])
    expect(argv.join(' ')).not.toContain(input.marker)
    expect(options.timeout).toBeGreaterThan(0)
  })

  it('recovers a lost create response, rejects duplicates across lists and refuses ambiguous matches', async () => {
    const first = await saveAppleReminder(input)
    expect(await saveAppleReminder(input)).toBe(first)
    await expect(saveAppleReminder({ ...input, listId: 'local-list' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    expect(rows).toHaveLength(1)
    rows.push({ ...rows[0], id: 'second' })
    await expect(saveAppleReminder({ ...input, title: 'Changed' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    expect(rows.map((row) => row.name)).toEqual([input.title, input.title])
  })

  it('recovers the unique live alert on cancellation when iCloud changed its ID', async () => {
    const existingId = await saveAppleReminder(input)
    rows[0].id = 'reassigned'
    await completeAppleReminder({ existingId, marker: input.marker, listId: input.listId })
    expect(rows[0].done).toBe(true)
    expect(rows).toHaveLength(1)
  })

  it('rejects both operations if another active copy exists, even with a valid Apple ID', async () => {
    const existingId = await saveAppleReminder(input)
    rows.push({ ...rows[0], id: 'dupe', listId: 'local-list' })
    await expect(
      completeAppleReminder({ existingId, marker: input.marker, listId: input.listId })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(saveAppleReminder({ ...input, existingId, title: 'New' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    expect(rows.every((row) => !row.done && row.name === input.title)).toBe(true)
  })

  it('does not report a turn-off when the destination list disappeared', async () => {
    await expect(
      completeAppleReminder({ existingId: 'stale', marker: input.marker, listId: 'removed' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('rejects changes when the native app failed to retain the exact alarm or completion', async () => {
    const existingId = await saveAppleReminder(input)
    const row = rows[0]
    const oldAlarm = row.remindMeDate
    Object.defineProperty(row, 'remindMeDate', { get: () => oldAlarm, set: () => undefined })
    await expect(
      saveAppleReminder({ ...input, existingId, at: '2027-11-07T09:30:59.000Z' })
    ).rejects.toMatchObject({ code: 'IO' })
    Object.defineProperty(row, 'done', { get: () => false, set: () => undefined })
    await expect(
      completeAppleReminder({ existingId, marker: input.marker, listId: input.listId })
    ).rejects.toMatchObject({ code: 'IO' })
    expect(rows).toHaveLength(1)
  })

  it('completes a generated reminder, tolerates deletion, and recreates it if requested', async () => {
    const existingId = await saveAppleReminder(input)
    const ref = { existingId, listId: input.listId, marker: input.marker }
    await completeAppleReminder(ref)
    expect(rows[0].done).toBe(true)
    expect(await saveAppleReminder({ ...input, existingId })).toBe(existingId)
    expect(rows[0].done).toBe(false)
    rows.length = 0
    await expect(completeAppleReminder(ref)).resolves.toBeUndefined()
    expect(rows).toHaveLength(0)
    await saveAppleReminder({ ...input, existingId })
    expect(rows).toHaveLength(1)
  })

  it.each([{ body: 'Private notes' }, { listId: 'local-list' }])(
    'protects a changed or moved reminder (%o)',
    async (edit) => {
      const existingId = await saveAppleReminder(input)
      Object.assign(rows[0], edit)
      const before = { ...rows[0] }
      const changed = { ...input, existingId, title: 'Changed' }
      await expect(saveAppleReminder(changed)).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(completeAppleReminder(changed)).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(rows).toEqual([before])
    }
  )

  it('never falls back to another list or a blank marker', async () => {
    await expect(saveAppleReminder({ ...input, listId: 'deleted' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(saveAppleReminder({ ...input, marker: ' ' })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(saveAppleReminder({ ...input, at: '2027-11-07' })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    expect(exec).toHaveBeenCalledTimes(1)
    expect(rows).toHaveLength(0)
  })

  it('does not run a command on other platforms', async () => {
    platform('linux')
    await expect(listAppleLists()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' })
    expect(exec).not.toHaveBeenCalled()
  })

  it('queues a second save until the first has finished', async () => {
    let finish!: () => void
    exec.mockImplementationOnce((_file, _args, _options, done) =>
      stdin(() => {
        finish = () => done(null, '"first"', '')
      })
    )
    const first = saveAppleReminder(input)
    const second = saveAppleReminder({ ...input, marker: 'second' })
    await Promise.resolve()
    expect(exec).toHaveBeenCalledTimes(1)
    finish()
    expect(await first).toBe('first')
    await expect(second).resolves.toBe('generated-1')
  })

  it('rejects malformed script output without disclosing its contents', async () => {
    exec.mockImplementationOnce((_file, _args, _options, done) =>
      stdin(() => done(null, input.marker, ''))
    )
    const error = await listAppleLists().catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'IO' })
    expect(String(error)).not.toContain(input.marker)
  })

  it.each([
    { code: 'PERMISSION', stderr: '(-1743)', killed: false },
    { code: 'TIMEOUT', stderr: '', killed: true },
    { code: 'IO', stderr: 'unexpected failure', killed: false }
  ])('maps $code without echoing private error text', async ({ code, stderr, killed }) => {
    exec.mockImplementationOnce((_file, _args, _options, done) =>
      stdin(() => done({ killed }, '', stderr + input.marker))
    )
    const error = await saveAppleReminder(input).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AppError)
    expect(error).toMatchObject({ code, details: undefined })
    expect(String(error)).not.toContain(input.marker)
    await expect(saveAppleReminder(input)).resolves.toBe('generated-1')
  })
})
