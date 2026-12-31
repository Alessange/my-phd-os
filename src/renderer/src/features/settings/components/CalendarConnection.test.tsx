import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { AppError } from '@shared/errors'
import type { CalendarConnectionState } from '@shared/ipc/channels/appleCalendar'
import { queryClient } from '@renderer/app/queryClient'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../../tests/setup/renderer'
import { CalendarConnection } from './CalendarConnection'

vi.mock('@renderer/hooks/usePlatform', () => ({ usePlatform: vi.fn() }))
let current: CalendarConnectionState
const accounts = [
  { id: 'i', title: 'Home', account: 'iCloud' },
  { id: 'w', title: 'Meetings', account: 'Work' }
]
const calls = (): string[] =>
  windowApi.invoke.mock.calls.map(([name]) => name).filter((name) => name.startsWith('calendar:'))
const click = async (name: string): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name }))
beforeEach(() => {
  vi.mocked(usePlatform).mockReturnValue({
    isMac: true,
    isLinux: false,
    isWindows: false,
    modLabel: '⌘'
  })
  current = { mode: 'off', ids: [] }
  windowApi.respond('calendar:connection', () => current)
  windowApi.respond('calendar:accounts', accounts)
  windowApi.respond('calendar:connect', (input) => {
    current = input as CalendarConnectionState
    return current
  })
})

it('waits for an explicit permission request and separate confirmation, then allows switching to all and disconnecting', async () => {
  renderWithProviders(<CalendarConnection />)
  await screen.findByRole('button', { name: 'Connect Apple Calendar' })
  expect(calls()).toEqual(['calendar:connection'])
  await click('Connect Apple Calendar')
  expect(await screen.findByRole('button', { name: 'Connect' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox', { name: /Meetings/ }))
  expect(calls()).toEqual(['calendar:connection', 'calendar:accounts'])
  await click('Connect')
  expect(await screen.findByText('Read-only · 1 selected')).toBeVisible()
  expect(current).toEqual({ mode: 'selected', ids: ['w'] })
  await click('Manage')
  expect(await screen.findByRole('checkbox', { name: /Meetings/ })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', { name: 'All calendars' }))
  expect(screen.getByText(/including accounts you add later/)).toBeVisible()
  await click('Save changes')
  expect(await screen.findByText('Read-only · All current and future calendars')).toBeVisible()
  expect(current).toEqual({ mode: 'all', ids: [] })
  await click('Disconnect')
  await screen.findByRole('button', { name: 'Connect Apple Calendar' })
  expect(current).toEqual({ mode: 'off', ids: [] })
  expect(calls().filter((name) => name === 'calendar:accounts')).toHaveLength(2)
})

it('cancels without saving, reports denied access and never retries permission automatically', async () => {
  renderWithProviders(<CalendarConnection />)
  await click('Connect Apple Calendar')
  await click('Cancel')
  windowApi.respond('calendar:accounts', () => {
    throw new AppError('PERMISSION', 'Allow calendar access.')
  })
  await click('Connect Apple Calendar')
  expect(await screen.findByRole('alert')).toHaveTextContent('Allow calendar access.')
  expect(calls()).toEqual(['calendar:connection', 'calendar:accounts', 'calendar:accounts'])
})

it('refreshes the most recent cached Apple range on request without asking for permission again', async () => {
  current = { mode: 'all', ids: [] }
  renderWithProviders(<CalendarConnection />)
  const fetch = vi.fn().mockResolvedValue([])
  await queryClient.fetchQuery({ queryKey: ['calendar', 'apple', 'recent'], queryFn: fetch })
  await click('Refresh')
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(await screen.findByRole('status')).toHaveTextContent('Calendar refreshed.')
  expect(calls()).toEqual(['calendar:connection', 'calendar:connection'])
})

it('stays hidden on other platforms and makes no calendar requests', () => {
  vi.mocked(usePlatform).mockReturnValue({
    isMac: false,
    isLinux: true,
    isWindows: false,
    modLabel: 'Ctrl'
  })
  renderWithProviders(<CalendarConnection />)
  expect(screen.queryByText('Apple Calendar')).toBeNull()
  expect(calls()).toEqual([])
})

it('distinguishes Exchange calendars while editing and only persists explicit trimmed labels', async () => {
  windowApi.respond('calendar:accounts', [
    {
      id: 'campus',
      account: 'Exchange',
      title: 'Calendar',
      accountLabel: 'university@example.org'
    },
    { id: 'job', account: 'Exchange', title: 'Calendar', accountLabel: 'office@example.org' }
  ])
  renderWithProviders(<CalendarConnection />)
  await click('Connect Apple Calendar')
  expect(await screen.findByRole('checkbox', { name: /office@example.org/ })).toBeVisible()
  await userEvent.click(screen.getByRole('radio', { name: 'All calendars' }))
  expect(screen.queryByRole('textbox')).toBeNull()
  await click('Edit labels')
  const label = screen.getByRole('textbox', { name: /university@example.org/ })
  expect(label).toHaveAttribute('maxlength', '32')
  await userEvent.type(label, '  Campus  ')
  await userEvent.type(screen.getByRole('textbox', { name: /office@example.org/ }), '   ')
  await click('Hide labels')
  await click('Connect')
  await screen.findByRole('button', { name: 'Manage' })
  expect(current).toEqual({ mode: 'all', ids: [], labels: { campus: 'Campus' } })
  expect(screen.queryByText(/university@example.org/)).toBeNull()

  await click('Manage')
  await click('Edit labels')
  expect(screen.getByRole('textbox', { name: /university@example.org/ })).toHaveValue('Campus')
  await userEvent.click(screen.getByRole('radio', { name: 'Selected only' }))
  await userEvent.click(screen.getByRole('checkbox', { name: /office@example.org/ }))
  expect(screen.getByRole('textbox', { name: /university@example.org/ })).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox', { name: /office@example.org/ }), 'Lab')
  await click('Save changes')
  await screen.findByRole('button', { name: 'Manage' })
  expect(current).toEqual({ mode: 'selected', ids: ['job'], labels: { job: 'Lab' } })
  await click('Disconnect')
  await screen.findByRole('button', { name: 'Connect Apple Calendar' })
  expect(current).toEqual({ mode: 'off', ids: [] })
})

it('drops empty labels and never sends the system account label as a default', async () => {
  current = { mode: 'selected', ids: ['w'], labels: { w: 'Lab' } }
  renderWithProviders(<CalendarConnection />)
  await click('Manage')
  await click('Edit labels')
  await userEvent.clear(screen.getByRole('textbox', { name: /Meetings/ }))
  await click('Save changes')
  await screen.findByRole('button', { name: 'Manage' })
  expect(current).toEqual({ mode: 'selected', ids: ['w'] })
})
