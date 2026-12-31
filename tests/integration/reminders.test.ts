import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { channels } from '../../src/shared/ipc/contract'
import type { OkResponse } from '../../src/shared/types/common'
import type { ReminderLink, ReminderTarget } from '../../src/shared/ipc/channels/reminders'
import { AppError } from '../../src/shared/errors'
import { changeBus } from '../../src/main/database/changeBus'
import { closeDatabase, openDatabase } from '../../src/main/database/connection'
import { runMigrations } from '../../src/main/database/migrate'
import { createSubscription } from '../../src/main/database/repositories/conferenceSubscriptions'
import {
  setConferenceDeadlineStatus,
  upsertConferenceDeadline
} from '../../src/main/database/repositories/conferenceDeadlines'
import {
  followConference,
  unfollowConference
} from '../../src/main/database/repositories/followedConferences'
import { clearAllUserData } from '../../src/main/database/repositories/maintenance'
import {
  createPersonalDeadline,
  deletePersonalDeadline,
  updatePersonalDeadline
} from '../../src/main/database/repositories/personalDeadlines'
import { createTodo, deleteTodo, updateTodo } from '../../src/main/database/repositories/todos'
import { applyBackup, collectBackup } from '../../src/main/filesystem/backup'
import { reminderHandlers } from '../../src/main/ipc/handlers/reminders'
import type { HandlerContext } from '../../src/main/ipc/registry'
import {
  completeAppleReminder,
  listAppleLists,
  testAppleReminder,
  saveAppleReminder
} from '../../src/main/reminders/apple'

// No native automation or real lists, even when the tests run on a Mac.
vi.mock('../../src/main/reminders/apple', () => ({
  listAppleLists: vi.fn(),
  testAppleReminder: vi.fn(),
  saveAppleReminder: vi.fn(),
  completeAppleReminder: vi.fn()
}))

const now = '2027-01-01T00:00:00.000Z'
const future = '2027-01-05T08:00:00.000Z'
const deadlineAt = '2027-01-08T14:30:00.000Z'
const listId = 'test-list'
let db: DatabaseSync
let ctx: HandlerContext

const links = (): ReminderLink[] => reminderHandlers['reminders:links'](undefined, ctx)
const save = (target: ReminderTarget, at = future, list = listId): Promise<ReminderLink> =>
  reminderHandlers['reminders:save']({ ...target, at, listId: list }, ctx)
const cancel = (target: ReminderTarget): Promise<OkResponse> =>
  reminderHandlers['reminders:cancel'](target, ctx)
const todoTarget = (): ReminderTarget => ({
  kind: 'todo',
  id: createTodo(db, { title: 'Submit draft', dueDate: '2027-01-07' }).id
})

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  ctx = { db, now: () => now } as HandlerContext
  vi.resetAllMocks()
  vi.mocked(saveAppleReminder).mockResolvedValue('apple-test-id')
  vi.mocked(completeAppleReminder).mockResolvedValue(undefined)
})

afterEach(() => {
  changeBus.flush()
  closeDatabase(db)
})

describe('Apple Reminders integration', () => {
  it('only contacts Apple on explicit requests and restricts the renderer input', async () => {
    const target = todoTarget()
    const request = { ...target, at: future, listId }
    const schema = channels['reminders:save'].request
    expect(schema.safeParse(request).success).toBe(true)
    expect(schema.safeParse({ ...request, title: 'Arbitrary' }).success).toBe(false)
    expect(schema.safeParse({ ...request, at: '2027-01-02' }).success).toBe(false)
    expect(schema.safeParse({ ...request, listId: ' ' }).success).toBe(false)
    expect(
      channels['reminders:cancel'].request.safeParse({ ...target, existingId: 'x' }).success
    ).toBe(false)
    expect(links()).toEqual([])
    await expect(save(target, now)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(save({ ...target, id: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(listAppleLists).not.toHaveBeenCalled()
    expect(saveAppleReminder).not.toHaveBeenCalled()
    expect(completeAppleReminder).not.toHaveBeenCalled()
    const lists = [{ id: listId, name: 'Research', account: 'iCloud', isDefault: true }]
    vi.mocked(listAppleLists).mockResolvedValue(lists)
    expect(await reminderHandlers['reminders:lists']()).toEqual(lists)
  })

  it('allows only a list ID for a test and keeps tests outside local user data', async () => {
    const schema = channels['reminders:test'].request
    expect(schema.safeParse({ listId: '' }).success).toBe(false)
    expect(schema.safeParse({ listId, title: 'Custom' }).success).toBe(false)
    expect(schema.safeParse({ listId, at: future }).success).toBe(false)
    const at = '2027-01-01T00:02:00.000Z'
    vi.mocked(testAppleReminder).mockResolvedValue({ at })
    const result = await reminderHandlers['reminders:test'](schema.parse({ listId }), ctx)
    expect(result).toEqual({ at })
    expect(testAppleReminder).toHaveBeenCalledWith(listId, now)
    expect(links()).toEqual([])
    expect(saveAppleReminder).not.toHaveBeenCalled()
  })

  it('keeps a stable private marker through timeout, retry, edits and reactivation', async () => {
    const target = todoTarget()
    const bridge = vi.mocked(saveAppleReminder)
    bridge.mockRejectedValueOnce(new AppError('TIMEOUT', 'Timed out'))
    await expect(save(target)).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(links()).toEqual([])
    const { marker } = bridge.mock.calls[0][0]
    expect(marker).not.toContain(target.id)
    const initial = await save(target, '2027-01-05T00:00:00-08:00')
    expect(initial).toEqual({ ...target, at: future, listId, sourceDate: '2027-01-07' })
    expect(links()).toEqual([initial])
    expect(bridge).toHaveBeenLastCalledWith({
      title: 'Submit draft',
      at: future,
      marker,
      listId,
      existingId: undefined
    })
    await expect(save(target, future, 'another-list')).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(bridge).toHaveBeenCalledTimes(2)

    updateTodo(db, { id: target.id, title: 'Submit revision', dueDate: null })
    expect(links()).toEqual([initial])
    const updated = await save(target)
    expect(updated.sourceDate).toBeUndefined()
    expect(bridge).toHaveBeenLastCalledWith({
      title: 'Submit revision',
      at: future,
      marker,
      listId,
      existingId: 'apple-test-id'
    })
    updateTodo(db, { id: target.id, completed: true })
    await expect(save(target)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(completeAppleReminder).not.toHaveBeenCalled()

    vi.mocked(completeAppleReminder).mockRejectedValueOnce(new AppError('PERMISSION', 'Denied'))
    await expect(cancel(target)).rejects.toMatchObject({ code: 'PERMISSION' })
    expect(links()).toEqual([updated])
    await cancel(target)
    expect(completeAppleReminder).toHaveBeenCalledWith({
      marker,
      listId,
      existingId: 'apple-test-id'
    })
    expect(links()).toEqual([])
    updateTodo(db, { id: target.id, completed: false })
    await save(target, future, 'another-list')
    expect(bridge).toHaveBeenLastCalledWith(
      expect.objectContaining({ marker, listId: 'another-list' })
    )
    deleteTodo(db, target.id)
    expect(links()).toEqual([])
    expect(completeAppleReminder).toHaveBeenCalledTimes(2)
  })

  it('allows saves only for upcoming followed conferences and keeps a stale link cancellable', async () => {
    const sub = createSubscription(db, {
      url: 'https://example.org/feed.ics',
      label: 'Test',
      kind: 'official'
    })
    const { id } = upsertConferenceDeadline(db, {
      subscriptionId: sub.id,
      title: 'Demo 2027',
      deadlineAt,
      sourceUrl: sub.url,
      stableKey: 'demo',
      upstreamSnapshotHash: 'hash',
      status: 'upcoming',
      deadlineKind: 'deadline',
      allDay: false
    })
    const target = { id, kind: 'conference' } as const
    await expect(save(target)).rejects.toMatchObject({ code: 'VALIDATION' })
    followConference(db, id)
    await expect(save(target, '2027-01-08T14:30:01Z')).rejects.toMatchObject({ code: 'VALIDATION' })
    const link = await save(target, deadlineAt)
    expect(link.sourceDate).toBe(deadlineAt)
    setConferenceDeadlineStatus(db, id, 'tbd', null)
    await expect(save(target)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(links()).toEqual([link])
    await cancel(target)
    setConferenceDeadlineStatus(db, id, 'upcoming', deadlineAt)
    await save(target)
    unfollowConference(db, id)
    expect(links()).toEqual([])
    expect(completeAppleReminder).toHaveBeenCalledOnce()
  })

  it('sends only the personal deadline title and does not change the alert during local edits', async () => {
    const deadline = createPersonalDeadline(db, {
      title: 'Deadline',
      description: 'Private notes',
      deadlineAt,
      trackingStartAt: now,
      timezone: 'UTC',
      status: 'in_progress',
      category: 'academic',
      progress: 15,
      priority: 'medium'
    })
    const target = { kind: 'personal', id: deadline.id } as const
    const initial = await save(target)
    expect(initial.sourceDate).toBe(deadlineAt)
    expect(saveAppleReminder).toHaveBeenLastCalledWith({
      title: 'Deadline',
      at: future,
      marker: expect.any(String),
      listId,
      existingId: undefined
    })
    updatePersonalDeadline(db, deadline.id, { status: 'completed' })
    await expect(save(target)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(links()).toEqual([initial])
    deletePersonalDeadline(db, deadline.id)
    expect(links()).toEqual([])
    expect(completeAppleReminder).not.toHaveBeenCalled()
    expect(saveAppleReminder).toHaveBeenCalledOnce()
  })

  it('excludes local identifiers from backups and clears links without Apple writes', async () => {
    const target = todoTarget()
    const first = await save(target)
    const backup = collectBackup(db, { appVersion: '0.2.0', exportedAt: now })
    expect(backup.tables).not.toHaveProperty('apple_reminders')
    expect(JSON.stringify(backup)).not.toContain('apple-test-id')
    applyBackup(db, backup, 'merge')
    expect(links()).toEqual([first])
    applyBackup(db, backup, 'replace')
    expect(links()).toEqual([])
    await save(target)
    clearAllUserData(db)
    expect(links()).toEqual([])
    expect(completeAppleReminder).not.toHaveBeenCalled()
    expect(saveAppleReminder).toHaveBeenCalledTimes(2)
    expect(listAppleLists).not.toHaveBeenCalled()
  })

  it.each([{ completed: true }, { title: 'A revision' }, { dueDate: '2027-02-01' }])(
    'retains a cancellable link and warns if a local item changes during a write (%o)',
    async (patch) => {
      const target = todoTarget()
      vi.mocked(saveAppleReminder).mockImplementationOnce(async () => {
        updateTodo(db, { id: target.id, ...patch })
        return 'saved-during-edit'
      })
      await expect(save(target)).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(links()).toEqual([{ ...target, listId, at: future, sourceDate: '2027-01-07' }])
      expect(saveAppleReminder).toHaveBeenCalledOnce()
      expect(completeAppleReminder).not.toHaveBeenCalled()
      await cancel(target)
      expect(completeAppleReminder).toHaveBeenCalledWith(
        expect.objectContaining({ existingId: 'saved-during-edit' })
      )
      expect(links()).toEqual([])
    }
  )

  it('locks each target during writes and does not resurrect concurrent deletions', async () => {
    const target = todoTarget()
    let finish!: (id: string) => void
    vi.mocked(saveAppleReminder).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const pending = save(target)
    await expect(save(target)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(cancel(target)).rejects.toMatchObject({ code: 'CONFLICT' })
    const other = await save(todoTarget())
    deleteTodo(db, target.id)
    finish('apple-first')
    await expect(pending).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(links()).toEqual([other])
    expect(completeAppleReminder).not.toHaveBeenCalled()
  })
})
