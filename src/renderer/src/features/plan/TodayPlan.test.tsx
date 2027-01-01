import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@shared/types/calendar'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { useNavigation } from '@renderer/app/navigation'
import { useNow } from '@renderer/hooks/useNow'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { TodayPlan } from './TodayPlan'

vi.mock('@renderer/hooks/useNow', () => ({ useNow: vi.fn() }))

const day = '2028-07-10'
const at = (time: string): string => day + 'T' + time + '.000Z'
const now = at('08:00:00')
const timestamps = { createdAt: now, updatedAt: now }
const task = { id: 'draft', title: 'Revise draft', dueDate: day, ...timestamps }
const session = { id: 'writing', todoId: task.id, title: task.title, startedAt: at('07:50:00') }
const meeting = (start: string, end: string): CalendarEvent => ({
  id: start,
  title: 'Seminar',
  category: 'meeting',
  timezone: 'UTC',
  startAt: at(start),
  endAt: at(end),
  allDay: false,
  sourceManaged: false,
  ...timestamps
})
const starts = (): unknown[] =>
  windowApi.invoke.mock.calls.filter(([name]) => name === 'focus:start')

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  vi.mocked(useNow).mockReturnValue(now)
  useNavigation.setState({ page: 'todos', params: {}, hydrated: false })
  windowApi.respond('settings:get', {
    settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', clock: '24h' },
    ui: DEFAULT_UI_STATE
  })
  windowApi.respond('personalDeadlines:list', [])
  windowApi.respond('milestones:list', [])
  windowApi.respond('todos:list', [task])
  windowApi.respond('calendar:listEvents', [])
  windowApi.respond('focus:start', { ...session, startedAt: now })
})

it('withholds Start focus while checking connected calendars and when one is missing', async () => {
  windowApi.respond('calendar:connection', { mode: 'selected', ids: ['work', 'personal'] })
  const response = Promise.withResolvers<{ events: CalendarEvent[]; missing: number }>()
  windowApi.respond('calendar:external', () => response.promise)
  renderWithProviders(<TodayPlan collapse={vi.fn()} />)
  await waitFor(() =>
    expect(windowApi.invoke).toHaveBeenCalledWith('calendar:external', expect.anything())
  )
  expect(screen.queryByRole('button', { name: 'Start focus' })).toBeNull()
  response.resolve({ events: [], missing: 1 })
  expect(await screen.findByText(/Calendar check incomplete/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Start focus' })).toBeNull()
  expect(starts()).toHaveLength(0)
})

it('still warns about a known meeting during focus if a different calendar is unavailable', async () => {
  windowApi.respond('calendar:connection', { mode: 'selected', ids: ['work', 'personal'] })
  windowApi.respond('calendar:external', {
    events: [{ ...meeting('07:59:00', '08:30:00'), appleInvite: 'synced', sourceManaged: true }],
    missing: 1
  })
  windowApi.respond('focus:list', [session])
  renderWithProviders(<TodayPlan collapse={vi.fn()} />)
  expect(await screen.findByText('Time to pause')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'End session' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Mark done' })).toBeEnabled()
  expect(windowApi.invoke.mock.calls.map(([name]) => name)).not.toContain('focus:stop')
})

it('rechecks the actual click time before starting a slot with less than 15 minutes left', async () => {
  windowApi.respond('calendar:listEvents', [meeting('08:15:30', '09:00:00')])
  renderWithProviders(<TodayPlan collapse={vi.fn()} />)
  const button = await screen.findByRole('button', { name: 'Start focus' })
  expect(button).toBeEnabled()
  // Keep the rendered minute unchanged, advancing only the actual wall clock.
  vi.setSystemTime(new Date(at('08:00:31')))
  await userEvent.click(button)
  expect(starts()).toHaveLength(0)
})

it('keeps the opening fixed across back-to-back meetings and enables focus at the boundary', async () => {
  windowApi.respond('calendar:listEvents', [
    meeting('07:40:00', '08:10:00'),
    meeting('08:10:00', '08:30:00')
  ])
  const strip = <TodayPlan collapse={vi.fn()} />
  const { rerender } = renderWithProviders(strip)
  expect(await screen.findByText(/08:30.*09:15/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Start focus' })).toBeNull()
  for (const time of ['08:10:00', '08:30:00']) {
    vi.setSystemTime(new Date(at(time)))
    vi.mocked(useNow).mockReturnValue(at(time))
    rerender(<TodayPlan collapse={vi.fn()} />)
    expect(screen.getByText(/08:30.*09:15/)).toBeVisible()
    if (time === '08:10:00')
      expect(screen.queryByRole('button', { name: 'Start focus' })).toBeNull()
  }
  expect(starts()).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'Start focus' }))
  await waitFor(() => expect(starts()).toEqual([['focus:start', { todoId: task.id }]]))
})

it('distinguishes the repeated hour of a fall clock change', async () => {
  const before = '2028-11-05T05:50:00.000Z'
  vi.mocked(useNow).mockReturnValue(before)
  vi.setSystemTime(new Date(before))
  windowApi.respond('settings:get', {
    settings: {
      ...DEFAULT_SETTINGS,
      timezone: 'America/New_York',
      clock: '24h',
      focusBlockMinutes: 25
    },
    ui: DEFAULT_UI_STATE
  })
  renderWithProviders(<TodayPlan collapse={vi.fn()} />)
  const label = await screen.findByText(/01:50 .+ – 01:15 .+/)
  const [from, until] = label.textContent!.split(' – ')
  expect(from.slice(6)).not.toBe(until.slice(6))
})
