import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@shared/errors'
import type { AppleList, ReminderLink } from '@shared/ipc/channels/reminders'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { ReminderButton } from './ReminderDialog'

vi.mock('@renderer/hooks/usePlatform', () => ({ usePlatform: vi.fn() }))

const day = `${new Date().getUTCFullYear() + 1}-06-10`
const target = { kind: 'todo', id: 'draft' } as const
const list: AppleList = { id: 'lab', name: 'Lab', account: 'iCloud', isDefault: true }
const saved: ReminderLink = {
  ...target,
  sourceDate: day,
  at: day + 'T09:00:00.000Z',
  listId: list.id
}
const task = { target, title: 'Check citations', sourceDate: day }

const calls = (): string[] => windowApi.invoke.mock.calls.map(([channel]) => channel)
const open = async (): Promise<void> => {
  await userEvent.click(await screen.findByRole('button', { name: 'Set Apple reminder' }))
  await screen.findByRole('dialog', { name: 'Apple Reminders' })
}

describe('Apple reminder actions', () => {
  beforeEach(() => {
    vi.mocked(usePlatform).mockReturnValue({
      isMac: true,
      isWindows: false,
      isLinux: false,
      modLabel: '⌘'
    })
    windowApi.respond('settings:get', {
      settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', clock: '24h', dateFormat: 'iso' },
      ui: DEFAULT_UI_STATE
    })
    windowApi.respond('reminders:links', [])
    windowApi.respond('reminders:lists', [list])
  })

  it('hides the action and makes no reminder requests outside macOS', () => {
    vi.mocked(usePlatform).mockReturnValue({
      isMac: false,
      isWindows: false,
      isLinux: true,
      modLabel: 'Ctrl'
    })
    renderWithProviders(<ReminderButton {...task} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(calls().filter((name) => name.startsWith('reminders:'))).toEqual([])
  })

  it('reads only local links before opening, and dismissing the dialog makes no writes', async () => {
    renderWithProviders(<ReminderButton {...task} compact />)
    const button = await screen.findByRole('button', {
      name: 'Set Apple reminder for Check citations'
    })
    expect(calls()).toContain('reminders:links')
    expect(calls()).not.toContain('reminders:lists')
    await userEvent.click(button)
    expect(await screen.findByRole('combobox')).toHaveTextContent('iCloud · Lab')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls()).not.toContain('reminders:save')
    expect(calls()).not.toContain('reminders:cancel')
  })

  it('requires a list when the default is local and submits only the chosen list and time', async () => {
    windowApi.respond('reminders:lists', [
      { ...list, id: 'local', account: 'On My Mac' },
      { ...list, isDefault: false }
    ])
    windowApi.respond('reminders:save', saved)
    renderWithProviders(<ReminderButton {...task} />)
    await open()
    const lists = await screen.findByRole('combobox', { name: 'Reminders list' })
    const submit = screen.getByRole('button', { name: 'Set reminder' })
    expect(submit).toBeDisabled()
    await userEvent.click(lists)
    await userEvent.click(await screen.findByRole('option', { name: 'iCloud · Lab' }))
    expect(submit).toBeEnabled()
    expect(calls()).not.toContain('reminders:save')
    await userEvent.click(submit)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(windowApi.invoke).toHaveBeenCalledWith('reminders:save', {
      ...target,
      listId: 'lab',
      at: saved.at
    })
    expect(calls().filter((name) => name === 'reminders:save')).toHaveLength(1)
  })

  it('never preselects a similarly named work account or a duplicate default', async () => {
    windowApi.respond('reminders:lists', [{ ...list, account: 'iCloud work archive' }])
    renderWithProviders(<ReminderButton {...task} />)
    await open()
    expect(await screen.findByRole('combobox')).toHaveTextContent('Choose an iCloud list')
    expect(screen.getByRole('button', { name: 'Set reminder' })).toBeDisabled()
    expect(calls()).not.toContain('reminders:save')
  })

  it('labels passed reminders honestly without automatically moving their time', async () => {
    windowApi.respond('reminders:links', [{ ...saved, at: '2020-04-05T22:04:45.000Z' }])
    renderWithProviders(<ReminderButton {...task} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Review reminder' }))
    expect(await screen.findByText(/alert time has passed/)).toHaveTextContent('22:04:45 UTC')
    expect(screen.getByRole('button', { name: 'Update reminder' })).toBeDisabled()
    expect(calls()).not.toContain('reminders:cancel')
    expect(calls()).not.toContain('reminders:save')
  })

  it('shows a permission error and retries list access only on request', async () => {
    windowApi.respond('reminders:lists', () => {
      throw new AppError('PERMISSION', 'Allow access in System Settings.')
    })
    renderWithProviders(<ReminderButton {...task} />)
    await open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Allow access in System Settings.')
    const save = screen.getByRole('button', { name: 'Set reminder' })
    expect(save).toBeDisabled()
    expect(calls().filter((name) => name === 'reminders:lists')).toHaveLength(1)
    windowApi.respond('reminders:lists', [list])
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByRole('combobox')
    expect(save).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(calls()).not.toContain('reminders:save')
  })

  it('blocks late times, then sends an exact preset and keeps the dialog open on failure', async () => {
    const conference = { kind: 'conference', id: 'round' } as const
    windowApi.respond('reminders:save', () => {
      throw new AppError('IO', 'Apple Reminders could not save the reminder.')
    })
    renderWithProviders(
      <ReminderButton target={conference} title="ICML" sourceDate={day + 'T14:00:43.000Z'} />
    )
    await open()
    await screen.findByRole('combobox')
    const submit = screen.getByRole('button', { name: 'Set reminder' })
    fireEvent.change(screen.getByLabelText(/Remind me/), { target: { value: day + 'T14:01' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a time at or before the deadline.')
    expect(submit).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '1 h before' }))
    await userEvent.click(submit)
    expect(await screen.findByRole('alert')).toHaveTextContent('could not save')
    expect(windowApi.invoke).toHaveBeenCalledWith('reminders:save', {
      ...conference,
      listId: 'lab',
      at: day + 'T13:00:43.000Z'
    })
    expect(submit).toBeEnabled()
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('keeps the linked list when a due date changes and never reassigns a missing list', async () => {
    windowApi.respond('reminders:links', [{ ...saved, sourceDate: undefined }])
    windowApi.respond('reminders:lists', [{ ...list, id: 'other' }])
    renderWithProviders(<ReminderButton {...task} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Review reminder' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('List unavailable')
    expect(screen.getByText(/due date has changed/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Update reminder' })).toBeDisabled()
    expect(calls()).not.toContain('reminders:save')
    expect(calls()).not.toContain('reminders:cancel')
  })

  it('lets a completed to-do turn off its existing reminder without reading Apple lists', async () => {
    windowApi.respond('reminders:links', [saved])
    windowApi.respond('reminders:cancel', { ok: true })
    renderWithProviders(<ReminderButton {...task} compact inactive />)
    await userEvent.click(await screen.findByRole('button', { name: /Review Apple reminder/ }))
    expect(screen.queryByRole('button', { name: 'Update reminder' })).not.toBeInTheDocument()
    expect(calls()).not.toContain('reminders:cancel')
    expect(screen.getByText(/leaves its Apple reminder active/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Turn off reminder' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(windowApi.invoke).toHaveBeenCalledWith('reminders:cancel', target)
    expect(calls()).not.toContain('reminders:lists')
    expect(calls()).not.toContain('reminders:save')
  })
})
