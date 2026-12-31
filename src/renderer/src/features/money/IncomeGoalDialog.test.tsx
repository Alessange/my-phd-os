import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { MoneyEntry } from '@shared/types/activity'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { useNavigation } from '@renderer/app/navigation'
import MoneyPage from '@renderer/pages/MoneyPage'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { IncomeGoalDialog } from './IncomeGoalDialog'

vi.mock('@renderer/hooks/useNow', () => ({ useNow: () => '2030-07-15T12:00:00.000Z' }))
const user = userEvent.setup({ pointerEventsCheck: 0 })
const row: MoneyEntry = {
  id: '1',
  kind: 'income',
  currency: 'CNY',
  amountCents: 5050,
  date: '2030-07-01',
  createdAt: '2030-07-01T12:00:00Z',
  note: ''
}

beforeEach(() => {
  useNavigation.setState({ page: 'money', params: { date: '2028-01-01' }, hydrated: false })
  windowApi.respond('money:list', [
    row,
    { ...row, id: '2', currency: 'USD', createdAt: '2030-07-09T11:30:00Z' },
    { ...row, id: '3', date: '2030-07-30' }
  ])
})

it('creates, edits and removes a goal without touching the ledger or relying on the selected period', async () => {
  renderWithProviders(<MoneyPage />)
  await user.click(await screen.findByRole('button', { name: 'Set monthly income goal' }))
  const form = within(await screen.findByRole('dialog'))
  const field = form.getByLabelText('Amount')
  expect(form.getByRole('combobox')).toHaveTextContent('USD')
  await user.click(form.getByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: 'CNY' }))
  await user.type(field, '101.001')
  expect(form.getByRole('button', { name: 'Save goal' })).toBeDisabled()
  await user.clear(field)
  await user.type(field, '101{Enter}')
  const bar = await screen.findByRole('progressbar', { name: 'Monthly income goal' })
  expect(bar).toHaveAttribute('aria-valuenow', '50')
  expect(bar).toHaveAttribute('aria-valuetext', '¥50.50 of ¥101.00')
  expect(windowApi.invoke).toHaveBeenCalledWith('settings:update', {
    incomeGoal: { currency: 'CNY', amountCents: 10100 }
  })
  await user.click(screen.getByRole('button', { name: 'Edit goal' }))
  const edit = await screen.findByLabelText('Amount')
  expect(edit).toHaveValue('101.00')
  await user.clear(edit)
  await user.type(edit, '50.49{Enter}')
  expect(await screen.findByText(/Goal reached/)).toBeVisible()
  expect(bar).toHaveAttribute('aria-valuenow', '100')
  await user.click(screen.getByRole('button', { name: 'Edit goal' }))
  await user.click(await screen.findByRole('button', { name: 'Remove goal' }))
  expect(await screen.findByRole('button', { name: 'Set monthly income goal' })).toBeEnabled()
  expect(windowApi.invoke).toHaveBeenCalledWith('settings:update', { incomeGoal: null })
  expect(
    windowApi.invoke.mock.calls.filter(([key]) => key === 'money:create' || key === 'money:delete')
  ).toHaveLength(0)
})

it('opens standalone, preserves maximum cents and keeps the form available after a failed write', async () => {
  windowApi.respond('settings:get', {
    settings: {
      ...DEFAULT_SETTINGS,
      incomeGoal: { currency: 'CAD', amountCents: Number.MAX_SAFE_INTEGER }
    },
    ui: DEFAULT_UI_STATE
  })
  windowApi.respond('settings:update', () => {
    throw new Error('Could not save')
  })
  const close = vi.fn()
  renderWithProviders(<IncomeGoalDialog close={close} />)
  const field = await screen.findByLabelText('Amount')
  expect(field).toHaveValue('90071992547409.91')
  await user.clear(field)
  await user.type(field, '10.02{Enter}')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save goal' })).toBeEnabled())
  expect(field).toHaveValue('10.02')
  expect(close).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(close).toHaveBeenCalledOnce()
})
