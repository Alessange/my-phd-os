import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { dispatchCommand } from '@renderer/app/commandBus'
import { useNavigation } from '@renderer/app/navigation'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { QuickTodo, TodoForm } from './TodoForm'
import { TodoList } from './TodoList'

const tagged = {
  id: 'task',
  title: 'Prepare proposal',
  incomeRelated: true,
  createdAt: '2028-01-10T01:00:00Z',
  updatedAt: '2028-01-10T01:00:00Z'
}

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
  expect(saves[0][1]).not.toHaveProperty('incomeRelated')
})

it('accepts an editable local draft without saving or inferring the income tag', async () => {
  useNavigation.setState({ page: 'todos', hydrated: false, params: {} })
  windowApi.respond('milestones:list', [])
  windowApi.respond('todos:create', tagged)
  renderWithProviders(<QuickTodo />)
  act(() => {
    dispatchCommand('todos:create', { title: 'Follow up on sales revenue' })
  })
  expect(screen.getByLabelText('Task')).toHaveValue('Follow up on sales revenue')
  expect(screen.getByLabelText('Supports income goal')).not.toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  act(() => {
    dispatchCommand('todos:create', {
      title: 'Prepare',
      incomeRelated: 'true',
      date: '2028-01-11'
    })
  })
  expect(screen.getByLabelText('Supports income goal')).toBeChecked()
  await userEvent.type(screen.getByLabelText('Task'), ' proposal')
  expect(windowApi.invoke).not.toHaveBeenCalledWith('todos:create', expect.anything())
  await userEvent.click(screen.getByRole('button', { name: 'Add to-do' }))
  await waitFor(() =>
    expect(windowApi.invoke).toHaveBeenCalledWith(
      'todos:create',
      expect.objectContaining({
        title: 'Prepare proposal',
        incomeRelated: true,
        dueDate: '2028-01-11'
      })
    )
  )
})

it('lets the user remove an existing tag independently of the title and date', async () => {
  const close = vi.fn()
  windowApi.respond('milestones:list', [])
  windowApi.respond('todos:update', { ...tagged, incomeRelated: undefined })
  renderWithProviders(<TodoForm todo={tagged} close={close} />)
  const checkbox = screen.getByLabelText('Supports income goal')
  expect(checkbox).toBeChecked()
  await userEvent.click(checkbox)
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(windowApi.invoke).toHaveBeenCalledWith(
    'todos:update',
    expect.objectContaining({
      id: tagged.id,
      title: tagged.title,
      incomeRelated: false
    })
  )
})

it.each([true, false])('marks only explicit income tasks in a list (compact %s)', (compact) => {
  windowApi.respond('milestones:list', [])
  renderWithProviders(
    <TodoList
      items={[tagged, { ...tagged, id: 'other', title: 'Track sales', incomeRelated: undefined }]}
      today="2028-01-10"
      compact={compact}
    />
  )
  expect(
    screen.getByRole('img', { name: 'Supports income goal' }).closest('button')
  ).toHaveTextContent(tagged.title)
})
