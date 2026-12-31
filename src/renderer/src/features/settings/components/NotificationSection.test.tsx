import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@shared/errors'
import type { AppleList } from '@shared/ipc/channels/reminders'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../../tests/setup/renderer'
import { NotificationSection } from './NotificationSection'

vi.mock('@renderer/hooks/usePlatform', () => ({ usePlatform: vi.fn() }))

const local: AppleList = { account: 'On My Mac', name: 'Private', id: 'local', isDefault: true }
const cloud: AppleList = { account: 'iCloud', name: 'Research', id: 'cloud', isDefault: false }
const calls = (): string[] =>
  windowApi.invoke.mock.calls
    .map(([channel]) => channel)
    .filter((name) => name.startsWith('reminders:'))
const check = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name: 'Check connection' }))

describe('iPhone notifications', () => {
  beforeEach(() => {
    vi.mocked(usePlatform).mockReturnValue({
      isMac: true,
      isWindows: false,
      isLinux: false,
      modLabel: '⌘'
    })
    windowApi.respond('reminders:lists', [local, cloud])
    windowApi.respond('reminders:test', { at: '2027-05-05T08:03:00.000Z' })
  })

  it('requires an explicit connection check, then a separate action to test the single cloud list', async () => {
    renderWithProviders(<NotificationSection />)
    expect(calls()).toEqual([])
    await check()
    expect(await screen.findByRole('combobox')).toHaveTextContent(cloud.name)
    expect(calls()).toEqual(['reminders:lists'])
    await userEvent.click(screen.getByRole('button', { name: 'Send test' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Verified in Apple Reminders on this Mac'
    )
    expect(screen.queryByRole('button', { name: 'Send test' })).not.toBeInTheDocument()
    expect(windowApi.invoke).toHaveBeenCalledWith('reminders:test', { listId: cloud.id })
    expect(calls()).toEqual(['reminders:lists', 'reminders:test'])
  })

  it('shows the verified instant including exact seconds and zone on a twelve-hour clock', async () => {
    windowApi.respond('settings:get', {
      settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', clock: '12h', dateFormat: 'iso' },
      ui: DEFAULT_UI_STATE
    })
    windowApi.respond('reminders:test', { at: '2027-05-05T20:03:59.000Z' })
    renderWithProviders(<NotificationSection />)
    await check()
    await userEvent.click(await screen.findByRole('button', { name: 'Send test' }))
    expect(await screen.findByRole('status')).toHaveTextContent('2027-05-05 · 8:03:59 PM UTC')
  })

  it('does not guess between several iCloud lists with no default', async () => {
    windowApi.respond('reminders:lists', [local, cloud, { ...cloud, id: 'extra', name: 'Work' }])
    renderWithProviders(<NotificationSection />)
    await check()
    const button = await screen.findByRole('button', { name: 'Send test' })
    expect(button).toBeDisabled()
    await userEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByRole('option', { name: local.name })).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('option', { name: 'Work' }))
    expect(button).toBeEnabled()
    await userEvent.click(button)
    expect(await screen.findByRole('status')).toHaveTextContent('Verified')
    expect(windowApi.invoke).toHaveBeenCalledWith('reminders:test', { listId: 'extra' })
  })

  it('avoids claiming sync or sending a test when only local lists are available', async () => {
    windowApi.respond('reminders:lists', [local])
    renderWithProviders(<NotificationSection />)
    await check()
    expect(await screen.findByRole('status')).toHaveTextContent('No iCloud lists found')
    expect(screen.queryByRole('button', { name: 'Send test' })).not.toBeInTheDocument()
    expect(calls()).toEqual(['reminders:lists'])
  })

  it('does not retry denied or failed requests without a fresh user action', async () => {
    windowApi.respond('reminders:lists', () => {
      throw new AppError('PERMISSION', 'Allow Automation in Settings.')
    })
    renderWithProviders(<NotificationSection />)
    await check()
    expect(await screen.findByRole('alert')).toHaveTextContent('Allow Automation')
    expect(calls()).toEqual(['reminders:lists'])
    windowApi.respond('reminders:lists', [cloud])
    windowApi.respond('reminders:test', () => {
      throw new AppError('IO', 'Could not verify the alert time.')
    })
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Send test' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify the alert time')
    expect(calls()).toEqual(['reminders:lists', 'reminders:lists', 'reminders:test'])
  })
})
