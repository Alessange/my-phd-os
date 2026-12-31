import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { useNavigation } from '@renderer/app/navigation'
import { triggerQuickCreate } from '@renderer/app/quickCreate'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import MoneyPage from '@renderer/pages/MoneyPage'
import { windowApi } from '../../../../../tests/setup/renderer'
import { EntryForm } from './EntryForm'

vi.mock('@renderer/hooks/useNow', () => ({ useNow: () => '2033-08-15T12:00:00.000Z' }))

beforeEach(() => useNavigation.setState({ page: 'money', hydrated: false, params: {} }))

it.each(['week', 'month'])('keeps an entry in the historical %s being viewed', async (period) => {
  useNavigation.setState({ params: { date: '2028-01-10', period } })
  renderWithProviders(<MoneyPage />)
  await screen.findByRole('radio', { name: 'Month' })
  act(triggerQuickCreate)
  expect(await screen.findByLabelText('Date')).toHaveValue('2028-01-10')
  expect(windowApi.invoke.mock.calls.map(([channel]) => channel)).not.toContain('money:create')
})

it('deduplicates a burst of submit events before mutation state renders', async () => {
  const close = vi.fn()
  windowApi.respond('money:create', {
    id: 'one',
    kind: 'expense',
    amountCents: 1299,
    currency: 'USD',
    date: '2028-01-10',
    note: '',
    createdAt: '2028-01-10T01:00:00Z'
  })
  renderWithProviders(<EntryForm today="2028-01-10" initialCurrency="USD" close={close} />)
  const amount = screen.getByLabelText('Amount') as HTMLInputElement
  await userEvent.type(amount, '12.99')
  act(() => {
    fireEvent.submit(amount.form!)
    fireEvent.submit(amount.form!)
  })
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(windowApi.invoke.mock.calls.filter(([name]) => name === 'money:create')).toHaveLength(1)
})
