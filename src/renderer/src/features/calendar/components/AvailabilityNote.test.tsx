import { screen } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../../tests/setup/renderer'
import { AvailabilityNote } from './AvailabilityNote'

const draft = {
  startAt: '2028-04-12T10:30:00.000Z',
  endAt: '2028-04-12T11:30:00.000Z',
  timezone: 'UTC'
}
const local = {
  ...draft,
  title: 'Existing lab',
  id: 'lab',
  sourceManaged: false,
  allDay: false,
  category: 'meeting' as const,
  createdAt: draft.startAt,
  updatedAt: draft.startAt
}

it('keeps local conflicts but withholds next openings if an account is missing', async () => {
  windowApi.respond('calendar:connection', { mode: 'all', ids: [] })
  windowApi.respond('calendar:external', { events: [], missing: 1 })
  windowApi.respond('calendar:listEvents', [local])
  renderWithProviders(<AvailabilityNote {...draft} repeating={false} move={vi.fn()} />)
  expect(await screen.findByText(/Some calendars could not be checked/)).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('Existing lab')
  expect(screen.queryByRole('button', { name: /Use next opening/ })).toBeNull()
})

it('checks only the first date and never reschedules the entire series automatically', async () => {
  windowApi.respond('calendar:listEvents', [local])
  renderWithProviders(<AvailabilityNote {...draft} repeating move={vi.fn()} />)
  expect(await screen.findByText(/First date/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Use next opening/ })).toBeNull()
})
