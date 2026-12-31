import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { useNavigation } from '@renderer/app/navigation'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { TodoForm } from './TodoForm'

it('saves a dated task only once on repeated submission', async () => {
  const close = vi.fn()
  useNavigation.setState({
    page: 'todos',
    hydrated: false,
    params: { view: 'day', date: '2028-01-10' }
  })
  windowApi.respond('milestones:list', [])
  windowApi.respond('todos:create', {
    id: 'one',
    title: 'Task',
    dueDate: '2028-01-10',
    createdAt: '2028-01-10T01:00:00Z',
    updatedAt: '2028-01-10T01:00:00Z'
  })
  renderWithProviders(<TodoForm initial={{ date: '2028-01-10' }} close={close} />)
  const task = screen.getByLabelText('Task') as HTMLInputElement
  await userEvent.type(task, 'Task')
  act(() => {
    fireEvent.submit(task.form!)
    fireEvent.submit(task.form!)
  })
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  const saves = windowApi.invoke.mock.calls.filter(([name]) => name === 'todos:create')
  expect(saves).toHaveLength(1)
  expect(saves[0][1]).toMatchObject({ dueDate: '2028-01-10', title: 'Task' })
})
