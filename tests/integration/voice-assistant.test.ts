import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { safeStorage } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { interpret, loadKey, status, storeKey } from '../../src/main/assistant/cloud'
import { voiceHandlers } from '../../src/main/ipc/handlers/voice'
import type { HandlerContext } from '../../src/main/ipc/registry'
import { commitVoice } from '../../src/main/assistant/commit'
import { changeBus } from '../../src/main/database/changeBus'
import { closeDatabase, openDatabase } from '../../src/main/database/connection'
import { runMigrations } from '../../src/main/database/migrate'
import { listMoneyEntries } from '../../src/main/database/repositories/activity'
import { getMeta, setMeta } from '../../src/main/database/repositories/appMeta'
import { listEvents } from '../../src/main/database/repositories/calendarEvents'
import { patchSettings } from '../../src/main/database/repositories/settings'
import { createTodo, listTodos } from '../../src/main/database/repositories/todos'
import { writesSchema, type VoiceAction } from '../../src/shared/voice/types'

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptStringAsync: vi.fn(),
    decryptStringAsync: vi.fn()
  }
}))

const now = '2028-02-29T15:59:00.000Z'
const nextMonth = '2028-02-29T16:00:00.000Z' // Beijing midnight
const zone = 'America/New_York'
const todo = { type: 'todo', title: 'Read draft', dueDate: '2028-03-01' } as const
const event = {
  type: 'event',
  title: 'Lab meeting',
  start: '2028-03-01T09:00',
  end: '2028-03-01T10:15'
} as const
const expense = {
  type: 'expense',
  amountCents: 1200,
  currency: 'CNY',
  date: '2028-02-29',
  note: 'Snack'
} as const
const key = 'fake-key-for-test'
const request = vi.fn<typeof fetch>()
const prompt = 'Add a task to read the draft tomorrow'
let db: DatabaseSync

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  vi.stubGlobal('fetch', request.mockReset())
})
afterEach(() => {
  vi.unstubAllGlobals()
  changeBus.flush()
  closeDatabase(db)
})

function ask(at = now): Promise<VoiceAction[]> {
  return interpret(db, key, prompt, 'CNY', at, zone)
}
function reply(
  content: unknown = JSON.stringify({ actions: [todo] }),
  finish = 'stop',
  usage: unknown = { prompt_tokens: 1000, completion_tokens: 200 }
): Response {
  return Response.json({ choices: [{ finish_reason: finish, message: { content } }], usage })
}

describe('voice assistant cloud boundary', () => {
  it('keeps only the encrypted key in the app folder, and can disconnect', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    const dir = mkdtempSync(join(tmpdir(), 'voice-keys-'))
    const ciphertext = Buffer.from('fake-encrypted-bytes')
    try {
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValueOnce(false)
      await expect(storeKey(dir, key)).rejects.toMatchObject({ code: 'PERMISSION' })
      expect(readdirSync(dir)).toEqual([])
      vi.mocked(safeStorage.encryptStringAsync).mockResolvedValueOnce(ciphertext)
      vi.mocked(safeStorage.decryptStringAsync).mockResolvedValueOnce({
        result: key,
        shouldReEncrypt: false
      })
      await storeKey(dir, key)
      expect(safeStorage.encryptStringAsync).toHaveBeenCalledWith(key)
      expect(readdirSync(dir).map((file) => readFileSync(join(dir, file)))).toEqual([ciphertext])
      expect(status(db, dir, now)).toEqual({ connected: true, estimate: 0, budget: 30 })
      expect(await loadKey(dir)).toBe(key)
      expect(safeStorage.decryptStringAsync).toHaveBeenCalledWith(ciphertext)
      await storeKey(dir, null)
      expect(status(db, dir, now).connected).toBe(false)
      await expect(loadKey(dir)).rejects.toMatchObject({ code: 'PERMISSION' })
      expect(readdirSync(dir)).toEqual([])
      expect(request).not.toHaveBeenCalled()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('cannot recreate a key after disconnect while the keychain is unlocking', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    const dir = mkdtempSync(join(tmpdir(), 'voice-save-'))
    try {
      let release!: (data: Buffer) => void
      vi.mocked(safeStorage.encryptStringAsync).mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve
        })
      )
      const saving = storeKey(dir, key)
      await storeKey(dir, null)
      release(Buffer.from('encrypted'))
      await expect(saving).rejects.toMatchObject({ code: 'PERMISSION' })
      expect(readdirSync(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('cancels before keychain access returns without reserving or sending the transcript', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    const dir = mkdtempSync(join(tmpdir(), 'voice-cancel-'))
    try {
      vi.mocked(safeStorage.encryptStringAsync).mockResolvedValueOnce(Buffer.from('encrypted'))
      await storeKey(dir, key)
      let release!: () => void
      vi.mocked(safeStorage.decryptStringAsync).mockReturnValueOnce(
        new Promise((resolve) => {
          release = () => resolve({ result: key, shouldReEncrypt: false })
        })
      )
      const ctx = { db, paths: { userData: dir }, now: () => now } as HandlerContext
      const query = { text: prompt, currency: 'CNY' } as const
      const pending = voiceHandlers['voice:interpret'](query, ctx)
      await expect(voiceHandlers['voice:interpret'](query, ctx)).rejects.toMatchObject({
        code: 'CONFLICT'
      })
      voiceHandlers['voice:cancel']()
      release()
      await expect(pending).rejects.toMatchObject({ code: 'CANCELED' })
      expect(request).not.toHaveBeenCalled()
      expect(getMeta(db, 'voiceBudget')).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aborts an in-flight request and keeps the estimate for usage already dispatched', async () => {
    const controller = new AbortController()
    request.mockImplementationOnce(
      (_, options) =>
        new Promise((_, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('abort')))
        })
    )
    const pending = interpret(db, key, prompt, 'CNY', now, zone, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'CANCELED' })
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/100000')
  })

  it('keeps the reservation if reported token use is impossible', async () => {
    request.mockResolvedValueOnce(
      reply(undefined, 'stop', { prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 100 })
    )
    expect(await ask()).toEqual([todo])
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/100000')
  })

  it('sends just the selected utterance and local context, returns a preview and settles usage', async () => {
    const privateTask = createTodo(db, { title: 'Unrelated private record' })
    request.mockResolvedValueOnce(reply())
    const preview = ask()
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/100000')
    expect(await preview).toEqual([todo])
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/12000')
    expect(listTodos(db)).toEqual([privateTask])
    expect(request).toHaveBeenCalledTimes(1)
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + key }
    })
    const body = String(options?.body)
    expect(body).not.toContain(key)
    expect(body).not.toContain(privateTask.title)
    const parsed = JSON.parse(body)
    expect(parsed).toMatchObject({ model: 'qwen-plus', enable_thinking: false, max_tokens: 1024 })
    expect(parsed.messages).toHaveLength(2)
    expect(JSON.parse(parsed.messages[1].content)).toEqual({
      localTime: '2028-02-29T10:59',
      currency: 'CNY',
      text: prompt
    })
  })

  it('reserves the last available ¥0.01 before dispatch and refuses a concurrent request', async () => {
    setMeta(db, 'voiceBudget', '2028-02/299900000')
    request.mockResolvedValueOnce(reply())
    const first = ask()
    const second = ask()
    await expect(second).rejects.toMatchObject({ code: 'PERMISSION' })
    expect(await first).toEqual([todo])
    expect(request).toHaveBeenCalledTimes(1)
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/299912000')
  })

  it('resets on the Beijing month boundary and ignores late prior-month usage', async () => {
    let complete!: (response: Response) => void
    request
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve
        })
      )
      .mockResolvedValueOnce(reply())
    const old = ask()
    await ask(nextMonth)
    complete(reply())
    await old
    expect(getMeta(db, 'voiceBudget')).toBe('2028-03/12000')
  })

  it.each(['2028-02/not-a-cost', '2028-02/', 'bad-date/500', '2028-02/-1', '2028-02/500/100'])(
    'rejects a damaged budget (%s) before sending anything',
    async (value) => {
      setMeta(db, 'voiceBudget', value)
      await expect(ask()).rejects.toMatchObject({ code: 'IO' })
      expect(request).not.toHaveBeenCalled()
      expect(getMeta(db, 'voiceBudget')).toBe(value)
    }
  )

  it('keeps the reservation for unmetered calls and sanitizes provider errors', async () => {
    request
      .mockResolvedValueOnce(reply(undefined, 'stop', null))
      .mockRejectedValueOnce(new Error(key))
      .mockResolvedValueOnce(new Response(key, { status: 401 }))
    await expect(ask()).resolves.toEqual([todo])
    for (const code of ['NETWORK', 'PERMISSION']) {
      await expect(ask()).rejects.toMatchObject({ code, message: expect.not.stringContaining(key) })
    }
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/300000')
  })

  it.each([
    ['truncated output', JSON.stringify({ actions: [todo] }), 'length'],
    ['plain text', 'just some prose', 'stop'],
    ['empty actions', JSON.stringify({ actions: [] }), 'stop'],
    [
      'unexpected top-level fields',
      JSON.stringify({ actions: [todo], plan: 'something else' }),
      'stop'
    ],
    [
      'incomplete actions',
      JSON.stringify({ actions: [todo, { type: 'event', start: event.start }] }),
      'stop'
    ],
    ['an unknown operation', JSON.stringify({ actions: [{ type: 'delete', id: 'id' }] }), 'stop'],
    ['extra fields', JSON.stringify({ actions: [{ ...todo, completed: true }] }), 'stop'],
    ['an invalid amount', JSON.stringify({ actions: [{ ...expense, amountCents: -12 }] }), 'stop'],
    [
      'mixed read/write',
      JSON.stringify({ actions: [todo, { type: 'summary', period: 'month' }] }),
      'stop'
    ],
    ['an oversized batch', JSON.stringify({ actions: Array(13).fill(todo) }), 'stop']
  ])('declines replies with %s and saves no actions', async (_, content, finish) => {
    request.mockResolvedValueOnce(reply(content, finish))
    await expect(ask()).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(listTodos(db)).toEqual([])
    expect(listMoneyEntries(db)).toEqual([])
    expect(listEvents(db)).toEqual([])
    expect(getMeta(db, 'voiceBudget')).toBe('2028-02/12000')
  })
})

describe('voice assistant confirmation', () => {
  beforeEach(() => {
    patchSettings(db, { timezone: zone })
  })

  it('commits a mixed preview in the chosen timezone', () => {
    commitVoice(db, writesSchema.parse([todo, event, expense]), now)
    expect(listEvents(db)).toMatchObject([
      {
        title: event.title,
        timezone: zone,
        startAt: '2028-03-01T14:00:00.000Z',
        endAt: '2028-03-01T15:15:00.000Z',
        allDay: false
      }
    ])
    expect(listTodos(db)).toMatchObject([{ title: todo.title, dueDate: todo.dueDate }])
    expect(listMoneyEntries(db)).toMatchObject([
      { kind: 'expense', amountCents: 1200, currency: 'CNY' }
    ])
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    { start: '2028-03-01T11:00', end: '2028-03-01T10:00' },
    { start: '2028-03-12T02:30', end: '2028-03-12T04:00' }
  ])('rolls back the entire batch when a late calendar action is invalid ($start)', (interval) => {
    const previous = createTodo(db, { title: 'Existing task' })
    const batch = writesSchema.parse([todo, expense, event, { ...event, ...interval }])
    expect(() => commitVoice(db, batch, now)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION' })
    )
    expect(listTodos(db)).toEqual([previous])
    expect(listEvents(db)).toEqual([])
    expect(listMoneyEntries(db)).toEqual([])
  })

  it('avoids selecting the first occurrence of a repeated clock time for an alert', () => {
    const alert = { type: 'reminder', title: 'Return book', at: '2028-11-05T01:30' } as const
    expect(() => commitVoice(db, [alert], now)).toThrow(/occurs twice/)
    expect(listTodos(db)).toEqual([])
  })

  it('rejects past reminders and creates one local target for a future reminder', () => {
    const reminder = { type: 'reminder', title: 'Return book', at: '2028-02-29T10:59' } as const
    expect(writesSchema.safeParse([todo, reminder]).success).toBe(false)
    expect(() => commitVoice(db, [reminder], now)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION' })
    )
    expect(listTodos(db)).toEqual([])
    const { reminderTodo } = commitVoice(db, [{ ...reminder, at: '2028-03-01T11:00' }], now)
    expect(reminderTodo).toMatchObject({ title: reminder.title, dueDate: '2028-03-01' })
    expect(listTodos(db)).toEqual([reminderTodo])
    expect(request).not.toHaveBeenCalled()
  })
})
