import { screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@shared/types/calendar'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { Preview } from './Preview'

const date = '2028-06-15'
const utc = (time: string): string => date + 'T' + time + ':00.000Z'
const meeting: CalendarEvent = {
  id: 'meeting',
  title: 'Lab meeting',
  startAt: utc('09:00'),
  endAt: utc('10:00'),
  timezone: 'UTC',
  allDay: false,
  category: 'meeting',
  sourceManaged: true,
  createdAt: utc('00:00'),
  updatedAt: utc('00:00')
}
const preview = (): void => {
  renderWithProviders(
    <Preview
      actions={[{ type: 'event', title: 'Planning', start: date + 'T09:30', end: date + 'T10:30' }]}
      today={date}
      close={vi.fn()}
    />
  )
}

beforeEach(() => {
  windowApi.respond('settings:get', {
    settings: { ...DEFAULT_SETTINGS, timezone: 'UTC', clock: '24h' },
    ui: DEFAULT_UI_STATE
  })
  windowApi.respond('calendar:listEvents', [])
})

it('checks the exact proposed interval against connected calendars and does not write', async () => {
  windowApi.respond('calendar:connection', { mode: 'all', ids: [] })
  windowApi.respond('calendar:external', [
    { ...meeting, appleInvite: 'pending', sourceLabel: 'Work' }
  ])
  preview()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Overlaps Lab meeting · Work · 09:00 – 10:00'
  )
  expect(screen.getByText(/Local calendar only/)).toBeVisible()
  expect(windowApi.invoke).toHaveBeenCalledWith('calendar:external', {
    start: utc('09:30'),
    end: utc('10:30')
  })
  expect(windowApi.invoke).toHaveBeenCalledWith('calendar:listEvents', {
    rangeStart: utc('09:30'),
    rangeEnd: utc('10:30')
  })
  expect(windowApi.invoke.mock.calls.map(([channel]) => channel)).not.toContain(
    'calendar:createEvent'
  )
})

it('expands an imported recurring meeting and excludes free, all-day, cancelled and adjacent events', async () => {
  windowApi.respond('calendar:listEvents', [
    { ...meeting, id: 'free', free: true },
    { ...meeting, id: 'cancelled', status: 'cancelled' },
    { ...meeting, id: 'all', allDay: true, startAt: date, endAt: '2028-06-16' },
    { ...meeting, id: 'before', endAt: utc('09:30') },
    { ...meeting, id: 'after', startAt: utc('10:30'), endAt: utc('11:00') },
    {
      ...meeting,
      id: 'series',
      title: 'Weekly call',
      importedUid: 'uid',
      recurrenceRule: 'FREQ=WEEKLY',
      startAt: '2028-06-08T09:00:00.000Z',
      endAt: '2028-06-08T10:00:00.000Z'
    }
  ])
  preview()
  const warning = await screen.findByRole('alert')
  expect(warning).toHaveTextContent('Weekly call · Imported')
  expect(warning).not.toHaveTextContent('more')
})

it('shows an incomplete check and any known overlaps when a connected source fails', async () => {
  windowApi.respond('calendar:connection', { mode: 'all', ids: [] })
  windowApi.respond('calendar:external', () => {
    throw new Error('Unavailable')
  })
  windowApi.respond('calendar:listEvents', [meeting])
  preview()
  expect(await screen.findByText(/Some calendars could not/)).toBeVisible()
  await waitFor(() => expect(screen.getByText(/Overlaps Lab meeting/)).toBeVisible())
})

it('shows conflicts between two proposals in the same unsaved batch, excluding adjacent slots', async () => {
  const actions = [
    ['Draft', '09:00', '09:30'],
    ['Review', '09:30', '10:00'],
    ['Pilot', '09:40', '10:00']
  ].map(([title, start, end]) => ({
    type: 'event' as const,
    title,
    start: date + 'T' + start,
    end: date + 'T' + end
  }))
  renderWithProviders(<Preview actions={actions} today={date} close={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText(/Checking for conflicts/)).toBeNull())
  expect(screen.getByRole('alert')).toHaveTextContent('Overlaps Review in this command.')
})

it('reports partial calendar coverage alongside a known conflict', async () => {
  windowApi.respond('calendar:connection', { mode: 'selected', ids: ['work', 'home'] })
  windowApi.respond('calendar:external', {
    events: [{ ...meeting, appleInvite: 'pending', sourceLabel: 'Work' }],
    missing: 1
  })
  preview()
  expect(await screen.findByText(/Some calendars could not be checked/)).toBeVisible()
  expect(screen.getByText(/Overlaps Lab meeting/)).toBeVisible()
})
