import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import type { MoneyEntry } from '@shared/types/activity'
import { todayInZone } from '@shared/dates'
import { useNavigation } from '@renderer/app/navigation'
import { triggerQuickCreate } from '@renderer/app/quickCreate'
import MoneyPage from '@renderer/pages/MoneyPage'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'

const user = userEvent.setup({ pointerEventsCheck: 0 })
const entry: MoneyEntry = {
  id: '1',
  date: '2028-02-15',
  kind: 'expense',
  note: 'Lunch',
  currency: 'EUR',
  amountCents: 1230,
  createdAt: '2028-02-15T09:30:00Z'
}

beforeEach(() => {
  useNavigation.setState({ page: 'money', params: {}, hydrated: true })
})

it('defaults to the week, preselects the last currency, and saves exact cents on quick create', async () => {
  const rows = [
    entry,
    { ...entry, id: '2', currency: 'GBP', date: '2028-02-22', createdAt: '2028-02-01T09:30:00Z' }
  ]
  windowApi.respond('money:list', () => [...rows])
  windowApi.respond('money:create', (input) => {
    const row = { ...entry, id: '3', ...(input as object) }
    rows.push(row)
    return row
  })
  renderWithProviders(<MoneyPage />)
  expect(await screen.findByRole('radio', { name: 'Week' })).toBeChecked()
  act(triggerQuickCreate)
  const form = within(await screen.findByRole('dialog'))
  expect(form.getByLabelText('Date')).toHaveValue(todayInZone('system', new Date().toISOString()))
  expect(form.getByRole('combobox')).toHaveTextContent('EUR')
  await user.click(form.getByRole('radio', { name: 'Income' }))
  await user.type(form.getByLabelText('Amount'), '1.125')
  expect(form.getByRole('button', { name: 'Add entry' })).toBeDisabled()
  await user.clear(form.getByLabelText('Amount'))
  await user.type(form.getByLabelText('Amount'), '29.49')
  await user.type(form.getByLabelText('Note (optional)'), '  Travel refund  {Enter}')
  expect(await screen.findByText('Travel refund')).toBeVisible()
  expect(windowApi.invoke).toHaveBeenCalledWith(
    'money:create',
    expect.objectContaining({
      amountCents: 2949,
      kind: 'income',
      currency: 'EUR',
      note: 'Travel refund'
    })
  )
})

it('opens a linked day, moves between periods and confirms deletion before writing', async () => {
  useNavigation.setState({ params: { date: entry.date } })
  windowApi.respond('money:list', [entry])
  windowApi.respond('money:delete', () => {
    windowApi.respond('money:list', [])
    return { ok: true }
  })
  renderWithProviders(<MoneyPage />)
  expect(await screen.findByRole('radio', { name: 'Day' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Next day' }))
  expect(screen.queryByText('Lunch')).not.toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Month' }))
  expect(screen.getByText('Lunch')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Delete Lunch/ }))
  expect(windowApi.invoke).not.toHaveBeenCalledWith('money:delete', expect.anything())
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete entry' })
  )
  await waitFor(() => expect(screen.queryByText('Lunch')).not.toBeInTheDocument())
  expect(windowApi.invoke).toHaveBeenCalledWith('money:delete', { id: entry.id })
})

it('opens a new expense from a command and allows cancellation without a write', async () => {
  useNavigation.setState({ params: { create: 'true' } })
  renderWithProviders(<MoneyPage />)
  const form = within(await screen.findByRole('dialog'))
  expect(form.getByRole('radio', { name: 'Expense' })).toBeChecked()
  await user.click(form.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(windowApi.invoke).not.toHaveBeenCalledWith('money:create', expect.anything())
})
