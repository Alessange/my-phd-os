import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  ConferenceDeadlineView,
  ConferenceSubscription,
  RefreshStatus
} from '@shared/types/conference'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../../tests/setup/renderer'
import { ConferencePicker } from './ConferencePicker'

/**
 * Rows of the "Add conference" picker with the titles the CCF feed really has. The assertions on
 * class names are CONTRACTS, NOT LAYOUT PROOF: jsdom has no layout engine, so they only pin the
 * markup the layout relies on (a text column that may shrink, an Add button that may not). The
 * proof that the Add button stays inside the dialog is tests/e2e/conference-picker.spec.ts.
 */

const DAY = 24 * 60 * 60 * 1000
const at = (days: number): string => new Date(Date.now() + days * DAY).toISOString()

const BRACKET = 'Submissions form & conflicts / paper deadline (upload deadline Jan 29)'
const LONG_TITLE = `ACM SIGGRAPH 2027 Deadline [${BRACKET}]`
const SHORT_TITLE = 'AAAI 2027 Deadline'

const SUBSCRIPTION: ConferenceSubscription = {
  id: 's1',
  url: 'https://ccfddl.com/conference/deadlines_en.ics',
  label: 'deadlines_en',
  kind: 'official',
  language: 'en',
  filters: {},
  enabled: true,
  lastSuccessAt: at(-1),
  lastAttemptAt: at(-1),
  createdAt: at(-10),
  updatedAt: at(-1)
}

const STATUS: RefreshStatus = {
  inProgress: false,
  lastSuccessAt: at(-1),
  lastAttemptAt: at(-1),
  perSubscription: { s1: { subscriptionId: 's1', inProgress: false, lastSuccessAt: at(-1) } }
}

const view = (
  over: Partial<ConferenceDeadlineView> & { id: string; title: string }
): ConferenceDeadlineView => ({
  subscriptionId: 's1',
  subscriptionLabel: 'deadlines_en',
  sourceUrl: SUBSCRIPTION.url,
  status: 'upcoming',
  upstreamSnapshotHash: 'h1',
  createdAt: at(-10),
  updatedAt: at(-10),
  stableKey: over.id,
  deadlineKind: 'deadline',
  firstSeenAt: at(-10),
  lastSeenAt: at(0),
  allDay: false,
  deadlineAt: at(60),
  ...over
})

const LONG = view({
  id: 'long',
  title: LONG_TITLE,
  conferenceName: 'ACM SIGGRAPH',
  conferenceYear: 2027,
  ccfRank: 'A',
  coreRank: 'A*',
  thcplRank: 'A',
  comment: BRACKET,
  deadlineRound: BRACKET
})
const SHORT = view({
  id: 'short',
  title: SHORT_TITLE,
  conferenceName: 'AAAI',
  conferenceYear: 2027,
  ccfRank: 'A'
})

const renderPicker = (): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(<ConferencePicker open onOpenChange={() => {}} onAdvanced={() => {}} />)

const row = async (title: string): Promise<HTMLElement> => {
  const list = await screen.findByRole('list', { name: 'Search results' })
  const add = within(list).getByRole('button', { name: `Add ${title}` })
  const item = add.closest('li')
  if (!item) throw new Error(`no row for ${title}`)
  return item
}

describe('ConferencePicker rows with long feed titles', () => {
  beforeEach(() => {
    windowApi.respond('conferences:listSubscriptions', [SUBSCRIPTION])
    windowApi.respond('conferences:getRefreshStatus', STATUS)
    windowApi.respond('conferences:listDeadlines', [LONG, SHORT])
  })

  it('is a flex line whose text column may shrink and cuts every line with an ellipsis', async () => {
    renderPicker()
    const item = await row(LONG_TITLE)
    const textColumn = item.firstElementChild as HTMLElement

    expect(item.className).toContain('flex')
    expect(textColumn.className).toContain('min-w-0')
    expect(textColumn.className).toContain('flex-1')
    // Title and subline: the loop below would pass vacuously if the column ever had no lines.
    expect(textColumn.children).toHaveLength(2)
    for (const line of Array.from(textColumn.children)) {
      expect((line as HTMLElement).className).toContain('truncate')
    }
  })

  it('keeps min-w-0 on the list and the body above it as defence in depth next to the pinned dialog column', async () => {
    renderPicker()
    const item = await row(LONG_TITLE)
    const list = item.parentElement as HTMLElement
    const body = list.parentElement as HTMLElement

    expect(list).toHaveAccessibleName('Search results')
    expect(list.className).toContain('min-w-0')
    expect(body.className).toContain('min-w-0')
  })

  it('never lets the Add button shrink (belt and braces next to the shrinkable text)', async () => {
    renderPicker()
    const item = await row(LONG_TITLE)
    expect(within(item).getByRole('button', { name: `Add ${LONG_TITLE}` }).className).toContain(
      'shrink-0'
    )
  })

  it('shows the short title when the subline already repeats the bracket, like the board does', async () => {
    renderPicker()
    const item = await row(LONG_TITLE)

    // The visible title is the part before the bracket; the whole title stays in the tooltip and in
    // the accessible name of the button, and the subline still carries the bracket (also in full in
    // its own tooltip, because it is cut with an ellipsis when it does not fit).
    const visibleTitle = within(item).getByText('ACM SIGGRAPH 2027 Deadline', { exact: true })
    expect(visibleTitle).toHaveAttribute('title', LONG_TITLE)
    const subline = within(item).getByText(new RegExp(BRACKET.replace(/[()]/g, '\\$&')))
    expect(subline).toHaveAttribute('title', subline.textContent ?? '')
    expect(subline.textContent).toContain(`CCF A · CORE A* · TH-CPL A · ${BRACKET}`)
    expect(within(item).getByRole('button', { name: `Add ${LONG_TITLE}` })).toBeInTheDocument()
  })

  it('leaves a title without a bracket untouched', async () => {
    renderPicker()
    const item = await row(SHORT_TITLE)
    expect(within(item).getByText(SHORT_TITLE, { exact: true })).toBeInTheDocument()
  })
})
