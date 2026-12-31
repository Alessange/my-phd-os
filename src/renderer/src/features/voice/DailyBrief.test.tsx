import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { useNavigation } from '@renderer/app/navigation'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { DailyBrief } from './DailyBrief'

vi.mock('@renderer/hooks/useNow', () => ({ useNow: () => '2028-07-10T08:00:00.000Z' }))

const date = '2028-07-10'
const now = date + 'T08:00:00.000Z'
const times = { createdAt: now, updatedAt: now }
const task = { id: 'draft', title: 'Revise draft', dueDate: date, ...times }
const session = { id: 'session', todoId: task.id, title: task.title, startedAt: now }

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  windowApi.respond('settings:get', {
    settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', clock: '24h' },
    ui: DEFAULT_UI_STATE
  })
  windowApi.respond('calendar:listEvents', [])
  windowApi.respond('personalDeadlines:list', [])
  windowApi.respond('todos:list', [
    { ...task, id: 'tomorrow', title: 'Plan trip', dueDate: '2028-07-11' },
    task
  ])
  windowApi.respond('focus:start', session)
  useNavigation.setState({ page: 'calendar', params: {}, hydrated: false })
})

it('opens the next recurring event on its actual day and ignores cancellations', async () => {
  const event = {
    id: 'series',
    title: 'Reading group',
    category: 'meeting' as const,
    timezone: 'UTC',
    allDay: false,
    sourceManaged: false,
    startAt: '2028-07-03T09:00:00Z',
    endAt: '2028-07-03T10:00:00Z',
    recurrenceRule: 'FREQ=WEEKLY',
    ...times
  }
  windowApi.respond('calendar:listEvents', [
    event,
    {
      ...event,
      id: 'cancel',
      title: 'Cancelled',
      status: 'cancelled',
      startAt: '2028-07-03T08:30:00Z'
    }
  ])
  const close = vi.fn()
  renderWithProviders(<DailyBrief date={date} close={close} />)
  const button = await screen.findByRole('button', { name: /Reading group/ })
  expect(button).toHaveTextContent('In 60 min')
  await userEvent.click(button)
  expect(close).toHaveBeenCalledOnce()
  expect(useNavigation.getState().params).toMatchObject({
    date,
    eventId: 'series',
    key: 'series@2028-07-10T09:00:00.000Z'
  })
})

it('suggests an overdue task, but starts focus only on request', async () => {
  windowApi.respond('todos:list', [
    task,
    { ...task, id: 'late', title: 'Send notes', dueDate: '2028-07-09' }
  ])
  const close = vi.fn()
  renderWithProviders(<DailyBrief date={date} close={close} />)
  expect(await screen.findByText('Send notes')).toBeVisible()
  expect(windowApi.invoke.mock.calls.map(([channel]) => channel)).not.toContain('focus:start')
  await userEvent.click(screen.getByRole('button', { name: 'Focus' }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(windowApi.invoke).toHaveBeenCalledWith('focus:start', { todoId: 'late' })
})

it('keeps tomorrow separate from the current session and opens the nearest deadline across both kinds', async () => {
  windowApi.respond('focus:list', [session])
  windowApi.respond('personalDeadlines:list', [
    {
      id: 'paper',
      title: 'Personal paper',
      status: 'in_progress',
      priority: 'critical',
      progress: 25,
      deadlineAt: '2028-07-12T23:00:00Z',
      trackingStartAt: now,
      category: 'paper',
      timezone: 'UTC',
      ...times
    }
  ])
  windowApi.respond('conferences:listFollowed', [
    {
      id: 'conf',
      title: 'Submission',
      subscriptionId: 'feed',
      subscriptionLabel: 'Feed',
      deadlineAt: '2028-07-11T22:00:00Z',
      status: 'upcoming',
      followed: { conferenceDeadlineId: 'conf', followedAt: now },
      sourceUrl: 'https://example.org',
      upstreamSnapshotHash: 'a',
      stableKey: 'k',
      deadlineKind: 'deadline',
      firstSeenAt: now,
      lastSeenAt: now,
      allDay: false,
      ...times
    }
  ])
  renderWithProviders(<DailyBrief date="2028-07-11" close={vi.fn()} />)
  expect(await screen.findByText('Plan trip')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull()
  expect(screen.queryByText('Personal paper')).toBeNull()
  await userEvent.click(screen.getByText('Submission'))
  expect(useNavigation.getState()).toMatchObject({
    page: 'deadlines',
    params: { tab: 'conference', id: 'conf' }
  })
})

it('checks the chosen day outside the Today window and opens it directly', async () => {
  windowApi.respond('calendar:connection', { mode: 'all', ids: [] })
  windowApi.respond('calendar:external', [])
  const target = '2029-01-15'
  renderWithProviders(<DailyBrief date={target} close={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: /No conflicts · Open calendar/ }))
  expect(windowApi.invoke).toHaveBeenCalledWith('calendar:external', {
    start: target + 'T00:00:00.000Z',
    end: '2029-01-16T00:00:00.000Z'
  })
  expect(useNavigation.getState()).toMatchObject({
    page: 'calendar',
    params: { date: target, view: 'timeGridDay' }
  })
})

it('does not claim the day is clear when a connected calendar is unavailable', async () => {
  windowApi.respond('calendar:connection', { mode: 'all', ids: [] })
  windowApi.respond('calendar:external', { events: [], missing: 1 })
  renderWithProviders(<DailyBrief date={date} close={vi.fn()} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Calendar check incomplete')
  expect(screen.queryByText(/No remaining conflicts/)).toBeNull()
})
