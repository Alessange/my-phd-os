import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { useCommandPalette } from '@renderer/app/commands'
import { useNavigation } from '@renderer/app/navigation'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { DEFAULT_SETTINGS, DEFAULT_UI_STATE } from '@shared/types/settings'
import { windowApi } from '../../../../../tests/setup/renderer'
import { CommandPalette } from './CommandPalette'

const stamp = '2027-01-01T01:00:00.000Z'
const timestamps = { createdAt: stamp, updatedAt: stamp }

describe('CommandPalette', () => {
  beforeEach(() => {
    useNavigation.setState({ page: 'calendar', params: {}, hydrated: false })
    useCommandPalette.setState({ open: true })
    windowApi.respond('personalDeadlines:list', [])
    windowApi.respond('todos:list', [])
    windowApi.respond('settings:get', {
      settings: {
        ...DEFAULT_SETTINGS,
        timezone: 'America/Vancouver',
        dateFormat: 'iso',
        clock: '24h'
      },
      ui: DEFAULT_UI_STATE
    })
  })

  it('lists the shell commands grouped by section', async () => {
    renderWithProviders(<CommandPalette />)
    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument()
    for (const title of [
      'Go to Calendar',
      'Go to Deadlines',
      'Go to Settings',
      'Create…',
      'Import .ics files',
      'Use dark theme',
      'Toggle sidebar',
      'Settings: Data'
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument()
    }
    expect(screen.getByText('Go to today')).toBeInTheDocument()
    expect(screen.getByText('Navigate')).toBeInTheDocument()
    const channels = windowApi.invoke.mock.calls.map(([channel]) => channel)
    expect(channels).not.toContain('conferences:listFollowed')
    expect(channels).not.toContain('personalDeadlines:list')
    expect(channels).not.toContain('todos:list')
  })

  it('runs a navigation command and closes', async () => {
    renderWithProviders(<CommandPalette />)
    await userEvent.click(await screen.findByText('Go to Deadlines'))
    expect(useNavigation.getState().page).toBe('deadlines')
    expect(useCommandPalette.getState().open).toBe(false)
  })

  it('filters commands by the typed query', async () => {
    windowApi.respond('todos:list', [{ ...timestamps, id: 'todo', title: 'Prepare figures' }])
    renderWithProviders(<CommandPalette />)
    await userEvent.type(await screen.findByRole('combobox'), 'habits')
    expect(screen.getByText('Go to Habits')).toBeInTheDocument()
    expect(screen.queryByText('Go to Timeline')).not.toBeInTheDocument()
    await userEvent.keyboard('{Enter}')
    expect(useNavigation.getState().page).toBe('habits')
  })

  it('keeps a pasted command selected while searching local data', async () => {
    renderWithProviders(<CommandPalette />)
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'dark theme' } })
    expect(
      await screen.findByRole('option', { selected: true, name: /Use dark theme/ })
    ).toBeVisible()
  })

  it('selects a record after a pasted query triggers a cold lookup', async () => {
    windowApi.respond('todos:list', [{ ...timestamps, id: 'todo', title: 'ICML paper' }])
    renderWithProviders(<CommandPalette />)
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'ICML' } })
    expect(await screen.findByRole('option', { selected: true, name: /ICML paper/ })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    expect(useNavigation.getState()).toMatchObject({ page: 'todos', params: { id: 'todo' } })
  })

  it('opens a followed conference by year and full name using the keyboard', async () => {
    windowApi.respond('conferences:listFollowed', [
      {
        ...timestamps,
        id: 'conf',
        title: 'ICML',
        conferenceYear: 2027,
        fullName: 'International Conference on Machine Learning',
        subscriptionId: 'source',
        subscriptionLabel: 'CCF',
        sourceUrl: 'https://example.org/feed.ics',
        status: 'tbd',
        upstreamSnapshotHash: 'h',
        stableKey: 'key',
        deadlineKind: 'deadline',
        firstSeenAt: stamp,
        lastSeenAt: stamp,
        allDay: false
      }
    ])
    renderWithProviders(<CommandPalette />)
    await userEvent.type(await screen.findByRole('combobox'), 'machine 2027')
    expect(await screen.findByRole('option', { name: /ICML.*TBD/ })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    expect(useNavigation.getState()).toMatchObject({
      page: 'deadlines',
      params: { tab: 'conference', id: 'conf' }
    })
    expect(useCommandPalette.getState().open).toBe(false)
  })

  it('finds personal deadlines by tag, showing the instant in the display zone', async () => {
    windowApi.respond('personalDeadlines:list', [
      {
        ...timestamps,
        id: 'grant',
        title: 'Grant report',
        trackingStartAt: stamp,
        deadlineAt: stamp,
        timezone: 'UTC',
        category: 'paper',
        priority: 'high',
        status: 'in_progress',
        progress: 10,
        tags: ['LabFunding']
      }
    ])
    renderWithProviders(<CommandPalette />)
    await userEvent.type(await screen.findByRole('combobox'), 'funding')
    await userEvent.click(
      await screen.findByRole('option', { name: /Grant report.*2026-12-31.*17:00/ })
    )
    expect(useNavigation.getState()).toMatchObject({
      page: 'deadlines',
      params: { tab: 'personal', id: 'grant' }
    })
  })

  it('disambiguates same-name to-dos and leaves floating dates unchanged', async () => {
    windowApi.respond('todos:list', [
      { ...timestamps, id: 'a', title: 'Verify citations', completedAt: stamp },
      { ...timestamps, id: 'b', title: 'Verify citations', dueDate: '2027-01-01' }
    ])
    renderWithProviders(<CommandPalette />)
    await userEvent.type(await screen.findByRole('combobox'), 'citations')
    const rows = within(await screen.findByRole('group', { name: 'To-dos' })).getAllByRole('option')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('2027-01-01')
    expect(rows[1]).toHaveTextContent('Completed')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(useNavigation.getState()).toMatchObject({ page: 'todos', params: { id: 'a' } })
  })

  it('limits rendered hits after matching, ignoring IDs and removing results when cleared', async () => {
    windowApi.respond(
      'todos:list',
      Array.from({ length: 12 }, (_, i) => ({
        ...timestamps,
        id: 'zq782fakeid' + i,
        title: 'Experiment ' + i
      }))
    )
    renderWithProviders(<CommandPalette />)
    const input = await screen.findByRole('combobox')
    await userEvent.type(input, 'zq782fakeid')
    expect(await screen.findByText('No matches.')).toBeVisible()
    await userEvent.clear(input)
    await userEvent.type(input, 'experiment')
    expect(screen.getAllByText(/^Experiment /)).toHaveLength(5)
    await userEvent.type(input, ' 11')
    expect(screen.getByText('Experiment 11')).toBeVisible()
    await userEvent.clear(input)
    expect(screen.queryByText('Experiment 11')).not.toBeInTheDocument()
    expect(screen.getByText('Go to Calendar')).toBeVisible()
  })
})
