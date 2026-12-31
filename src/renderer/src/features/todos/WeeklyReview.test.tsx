import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Milestone } from '@shared/types/milestone'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import type { Todo } from '@shared/types/todo'
import { subscribeCommand } from '@renderer/app/commandBus'
import { useNavigation } from '@renderer/app/navigation'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { WeeklyReview } from './WeeklyReview'

const today = '2026-03-08'
const stamp = '2026-02-01T12:00:00.000Z'
const milestone: Milestone = {
  id: 'paper',
  title: 'Conference paper',
  status: 'in_progress',
  category: 'research',
  startAt: stamp,
  targetAt: '2026-04-01T12:00:00.000Z',
  progress: 20,
  createdAt: stamp,
  updatedAt: stamp
}
const task = (title: string, patch: Partial<Todo>): Todo => ({
  id: title,
  title,
  createdAt: stamp,
  updatedAt: stamp,
  linkedMilestoneId: milestone.id,
  ...patch
})

const settings = (weekStartsOn: 0 | 1): void =>
  windowApi.respond('settings:get', {
    settings: {
      ...DEFAULT_SETTINGS,
      timezone: 'America/New_York',
      dateFormat: 'iso',
      weekStartsOn
    },
    ui: DEFAULT_UI_STATE
  })

describe('Weekly review', () => {
  beforeEach(() => {
    settings(1)
    useNavigation.setState({ page: 'todos', params: {}, hydrated: false })
    windowApi.respond('milestones:list', [milestone])
  })

  it('uses the actual completion week across a clock change, independent of due dates', async () => {
    const items = [
      task('Before', { completedAt: '2026-03-02T04:59:59Z', dueDate: today }),
      task('At start', { completedAt: '2026-03-02T05:00:00Z', dueDate: '2026-02-01' }),
      task('At end', { completedAt: '2026-03-09T03:59:59Z' }),
      task('After', { completedAt: '2026-03-09T04:00:00Z' })
    ]
    renderWithProviders(<WeeklyReview items={items} today={today} />)
    await screen.findByText('2026-03-02 – 2026-03-08')
    expect(screen.getByText('At start')).toBeVisible()
    expect(screen.getByText('At end')).toBeVisible()
    expect(screen.queryByText('Before')).not.toBeInTheDocument()
    expect(screen.queryByText('After')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(screen.getByText('Before')).toBeVisible()
    expect(screen.queryByText('Next step')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(screen.getByText('No to-dos completed that week.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.getByText('Before')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'This week' }))
    expect(screen.getByText('At start')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled()
  })

  it('includes idle milestones and lets the user add a linked step or open the goal', async () => {
    renderWithProviders(<WeeklyReview items={[]} today={today} />)
    const create = vi.fn()
    const off = subscribeCommand('todos:create', create)
    try {
      await userEvent.click(await screen.findByRole('button', { name: 'Add next step' }))
      expect(create).toHaveBeenCalledWith({ linkedMilestoneId: 'paper', date: today })
    } finally {
      off()
    }
    await userEvent.click(screen.getByRole('button', { name: 'Conference paper' }))
    expect(useNavigation.getState()).toMatchObject({
      page: 'timeline',
      params: { milestoneId: 'paper' }
    })
  })

  it('offers the earliest open task and keeps completed goals in the record without next steps', async () => {
    windowApi.respond('milestones:list', [
      milestone,
      { ...milestone, id: 'last', title: 'Old work', status: 'completed' }
    ])
    const items = [
      task('Someday', {}),
      task('Later', { dueDate: '2026-03-20' }),
      task('First', { dueDate: today }),
      task('Published', { completedAt: '2026-03-08T18:00:00Z', linkedMilestoneId: 'last' })
    ]
    renderWithProviders(<WeeklyReview items={items} today={today} />)
    const completed = within(await screen.findByRole('row', { name: /Old work/ }))
    expect(completed.getByText('Published')).toBeVisible()
    expect(completed.queryByText('Add next step')).not.toBeInTheDocument()
    expect(screen.queryByText('Someday')).not.toBeInTheDocument()
    expect(screen.queryByText('Later')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'First' }))
    expect(useNavigation.getState()).toMatchObject({
      page: 'todos',
      params: { view: 'week', id: 'First' }
    })
  })

  it('honours a Sunday start, retains unlinked completions and offers milestone creation', async () => {
    settings(0)
    windowApi.respond('milestones:list', [])
    const items = [
      task('Unlinked', { linkedMilestoneId: undefined, completedAt: '2026-03-08T05:00:00Z' }),
      task('Stale link', { completedAt: '2026-03-08T07:00:00Z' }),
      task('Saturday', { completedAt: '2026-03-08T04:59:59Z' })
    ]
    renderWithProviders(<WeeklyReview items={items} today={today} />)
    await screen.findByText('2026-03-08 – 2026-03-14')
    const other = within(screen.getByRole('row', { name: /Other to-dos/ }))
    expect(other.getByText('Unlinked')).toBeVisible()
    expect(other.getByText('Stale link')).toBeVisible()
    expect(screen.queryByText('Saturday')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add milestone' }))
    expect(useNavigation.getState()).toMatchObject({ page: 'timeline', params: { create: 'true' } })
  })
})
