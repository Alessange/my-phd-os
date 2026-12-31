import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, it, vi, expect } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { FocusHistory } from './FocusHistory'

vi.mock('@renderer/hooks/useNow', () => ({ useNow: () => '2028-01-11T00:30:00.000Z' }))
const session = {
  id: 'one',
  todoId: 'task',
  title: 'Revise',
  startedAt: '2028-01-10T23:30:00.000Z'
}

beforeEach(() => {
  windowApi.respond('settings:get', {
    settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', clock: '24h' },
    ui: DEFAULT_UI_STATE
  })
  windowApi.respond('focus:list', [session])
})

it('shows the clipped local start when a running session crosses midnight', async () => {
  renderWithProviders(<FocusHistory date="2028-01-11" />)
  await userEvent.click(await screen.findByText(/30 min focused/))
  expect(screen.getByText('00:00')).toHaveAttribute('datetime', '2028-01-11T00:00:00.000Z')
  expect(screen.getByText('In progress')).toBeVisible()
})

it('shows a finished duration for yesterday even if the same timer is still running today', async () => {
  renderWithProviders(<FocusHistory date="2028-01-10" />)
  await userEvent.click(await screen.findByText(/30 min focused/))
  expect(screen.getByText('30 min')).toBeVisible()
  expect(screen.queryByText('In progress')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
})

it('retains all merged rows while counting each focused minute only once', async () => {
  windowApi.respond('focus:list', [
    {
      ...session,
      id: 'two',
      title: 'Draft',
      startedAt: '2028-01-10T23:00:00Z',
      endedAt: '2028-01-10T23:45:00Z'
    },
    session,
    {
      ...session,
      id: 'three',
      title: 'Read',
      startedAt: '2028-01-10T23:10:00Z',
      endedAt: '2028-01-10T23:15:00Z'
    }
  ])
  renderWithProviders(<FocusHistory date="2028-01-10" />)
  await userEvent.click(await screen.findByText(/1 h focused · 3 sessions/))
  expect(screen.getByText('Overlapping time is counted once.')).toBeVisible()
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})
