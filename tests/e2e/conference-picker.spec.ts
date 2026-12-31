import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { OFFICIAL_FEED_URLS } from '../../src/shared/constants/hosts'
import { launchApp, settle, waitForShell, type LaunchedApp } from './helpers/launchApp'

/**
 * "Add conference" picker, laid out for real: Chromium, the real stylesheet, the bundled font.
 *
 * Regression guard for the owner's report "you cannot even add a conference". Rows of the picker
 * carry feed titles of up to 264 characters ("ACM SIGGRAPH 2027 Deadline [Submissions form &
 * conflicts / paper deadline (upload deadline Jan 29)]"). They ran straight off the right edge of
 * the dialog, cut mid-word without an ellipsis, and the per-row Add button, which sits at the right
 * end of the row, was pushed out of sight. Nothing else could notice: jsdom has no layout, the
 * unit-test feeds use titles under 60 characters, and Playwright's `toBeVisible()` is satisfied by
 * an element that is rendered far outside the dialog. So this spec measures boxes.
 *
 * The feed is tests/fixtures/ccf/deadlines_en_long_titles_sample.ics: real VEVENTs of the
 * upstream feed with their deadlines moved to 2098/2099, because the picker hides passed rounds
 * and the list must not shrink as the calendar moves on. It is served by replacing `fetch` in the
 * main process: src/main/subscriptions/fetcher.ts is the only network module and it calls the
 * global. The run stays offline, and a request to any other URL is rejected loudly. E2E mode
 * (launchApp) already switches the background refresh off.
 */

const FEED = readFileSync(resolve('tests/fixtures/ccf/deadlines_en_long_titles_sample.ics'), 'utf8')
/** VEVENTs in the fixture; the longest title is 264 characters, five are over 90. */
const ROUNDS = 7
const SIGGRAPH_ROUNDS = 3
const SIGGRAPH_DEADLINE =
  'ACM SIGGRAPH 2027 Deadline [Submissions form & conflicts / paper deadline (upload deadline Jan 29)]'

/**
 * The smallest window the app allows and its default size (src/main/windows/mainWindow.ts). A
 * display that cannot hold the default size clamps it; the size that was reached is in the report.
 */
const WINDOWS = [
  { width: 960, height: 640 },
  { width: 1440, height: 900 }
] as const

interface PickerMeasurement {
  viewport: { width: number; height: number }
  dialog: { left: number; right: number; scrollWidth: number; clientWidth: number }
  rows: Array<{ name: string; actionLeft: number; actionRight: number; scrollWidth: number }>
  /** Human-readable findings with the numbers that prove them; empty when the layout holds. */
  problems: string[]
}

/**
 * Runs inside the page, so it must stay self-contained (Playwright serialises it). It measures the
 * open dialog and judges it in one go:
 * - the dialog fits the window and has no content hidden beyond its own edges;
 * - nothing inside it sticks out of its left or right edge (the footer link included);
 * - for every result row: the Add / Remove button lies inside the dialog and is what a click at its
 *   centre would hit, the row is not wider than it shows, and text that is cut off ends in an
 *   ellipsis.
 * It never calls scrollIntoView(): that would also scroll an overflow:hidden dialog sideways and
 * bring a clipped button back into reach, which is exactly the bug this test exists to catch.
 */
const measurePicker = (): PickerMeasurement => {
  const EPS = 1 // sub-pixel rounding
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
  if (!dialog) throw new Error('measurePicker: no dialog is open')
  const px = (value: number): number => Math.round(value)
  const label = (element: Element): string => {
    const text = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim()
    return `<${element.tagName.toLowerCase()}> "${text.length > 44 ? `${text.slice(0, 44)}…` : text}"`
  }
  const problems: string[] = []
  const box = dialog.getBoundingClientRect()
  const viewport = { width: window.innerWidth, height: window.innerHeight }

  if (
    box.left < -EPS ||
    box.top < -EPS ||
    box.right > viewport.width + EPS ||
    box.bottom > viewport.height + EPS
  ) {
    problems.push(
      `the dialog (x ${px(box.left)}–${px(box.right)}, y ${px(box.top)}–${px(box.bottom)}) does not fit the ${viewport.width}x${viewport.height} window`
    )
  }
  if (dialog.scrollWidth > dialog.clientWidth + EPS) {
    problems.push(
      `the dialog hides content beyond its edge: scrollWidth ${dialog.scrollWidth} > clientWidth ${dialog.clientWidth}`
    )
  }
  const list = dialog.querySelector<HTMLElement>('ul[aria-label="Search results"]')
  if (dialog.scrollLeft !== 0 || (list?.scrollLeft ?? 0) !== 0) {
    problems.push('the dialog or its list has been scrolled sideways')
  }

  const stray = [...dialog.querySelectorAll<HTMLElement>('*')].filter((element) => {
    if (element.closest('.sr-only')) return false
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && (rect.right > box.right + EPS || rect.left < box.left - EPS)
  })
  if (stray.length > 0) {
    const examples = stray
      .slice(0, 3)
      .map((element) => {
        const rect = element.getBoundingClientRect()
        return `${label(element)} x ${px(rect.left)}–${px(rect.right)}`
      })
      .join('; ')
    problems.push(
      `${stray.length} element(s) stick out of the dialog (x ${px(box.left)}–${px(box.right)}), e.g. ${examples}`
    )
  }

  const rows = list
    ? [...list.querySelectorAll<HTMLElement>(':scope > li[data-conference-id]')].map((row) => {
        // Bring the row into the list's own viewport by scrolling the list only (see above).
        const listBox = list.getBoundingClientRect()
        const before = row.getBoundingClientRect()
        if (before.top < listBox.top) list.scrollTop -= listBox.top - before.top
        else if (before.bottom > listBox.bottom) list.scrollTop += before.bottom - listBox.bottom

        const action = row.querySelector<HTMLElement>('button')
        const name = action?.getAttribute('aria-label') ?? label(row)
        const rect = action?.getBoundingClientRect()
        if (!action || !rect) {
          problems.push(`${name}: the row has no Add / Remove button`)
          return { name, actionLeft: 0, actionRight: 0, scrollWidth: row.scrollWidth }
        }
        if (
          rect.left < box.left - EPS ||
          rect.right > box.right + EPS ||
          rect.top < box.top - EPS ||
          rect.bottom > box.bottom + EPS
        ) {
          problems.push(
            `${name}: the button spans x ${px(rect.left)}–${px(rect.right)} but the dialog spans x ${px(box.left)}–${px(box.right)}`
          )
        }
        const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        const hit = document.elementFromPoint(centre.x, centre.y)
        if (!hit || !action.contains(hit)) {
          problems.push(
            `${name}: nothing clickable is at the button's centre (${px(centre.x)}, ${px(centre.y)}); found ${hit ? label(hit) : 'nothing'}`
          )
        }
        if (row.scrollWidth > row.clientWidth + EPS) {
          problems.push(
            `${name}: the row is wider than it shows (scrollWidth ${row.scrollWidth} > clientWidth ${row.clientWidth})`
          )
        }
        for (const element of row.querySelectorAll<HTMLElement>('*')) {
          const style = getComputedStyle(element)
          if (
            element.scrollWidth > element.clientWidth + EPS &&
            style.overflowX !== 'visible' &&
            style.textOverflow !== 'ellipsis'
          ) {
            problems.push(`${name}: ${label(element)} is cut off without an ellipsis`)
          }
        }
        return {
          name,
          actionLeft: px(rect.left),
          actionRight: px(rect.right),
          scrollWidth: row.scrollWidth
        }
      })
    : []

  return {
    viewport,
    dialog: {
      left: px(box.left),
      right: px(box.right),
      scrollWidth: dialog.scrollWidth,
      clientWidth: dialog.clientWidth
    },
    rows,
    problems
  }
}

let launched: LaunchedApp

/**
 * Serves the fixture as the official English feed and loads it through the real pipeline
 * (addSubscription, refresh, parser, database), then reloads so the renderer starts from the data.
 */
const seedFeed = async ({ app, page }: LaunchedApp): Promise<void> => {
  await app.evaluate(
    (_electron, feed) => {
      const scope = globalThis as unknown as { fetch: typeof fetch; feedRequests: string[] }
      scope.feedRequests = []
      scope.fetch = (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        scope.feedRequests.push(url)
        return url === feed.url
          ? Promise.resolve(
              new Response(feed.text, { status: 200, headers: { 'content-type': 'text/calendar' } })
            )
          : Promise.reject(new Error(`e2e: blocked network request to ${url}`))
      }
    },
    { url: OFFICIAL_FEED_URLS.en, text: FEED }
  )
  const outcomes = await page.evaluate(async (url) => {
    await window.api.invoke('conferences:addSubscription', {
      url,
      kind: 'official',
      language: 'en',
      filters: {}
    })
    return window.api.invoke('conferences:refresh', { force: true })
  }, OFFICIAL_FEED_URLS.en)
  expect(outcomes).toHaveLength(1)
  expect(outcomes[0]).toMatchObject({ status: 'updated', added: ROUNDS })
  const requests = await app.evaluate(
    () => (globalThis as unknown as { feedRequests: string[] }).feedRequests
  )
  expect(requests).toEqual([OFFICIAL_FEED_URLS.en])
  await page.reload()
  await waitForShell(page)
}

/** Resizes the window to (at most) `size`, clamped to the display, and reports the viewport reached. */
const resizeWindow = async (
  { app, page }: LaunchedApp,
  size: { width: number; height: number }
): Promise<{ width: number; height: number }> => {
  await app.evaluate(({ BrowserWindow, screen }, wanted) => {
    const win = BrowserWindow.getAllWindows()[0]
    const area = screen.getDisplayMatching(win.getBounds()).workArea
    win.setContentSize(Math.min(wanted.width, area.width), Math.min(wanted.height, area.height))
  }, size)
  let previous = ''
  await expect
    .poll(async () => {
      const now = JSON.stringify(await page.evaluate(() => [innerWidth, innerHeight]))
      const unchanged = now === previous
      previous = now
      return unchanged
    })
    .toBe(true)
  return page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
}

/** Deadlines, Conference tab, Add conference; returns the open dialog. */
const openPicker = async (page: Page): Promise<Locator> => {
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button')
    .filter({ hasText: 'Deadlines' })
    .click()
  await page.getByRole('tab', { name: 'Conference Deadlines' }).click()
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Add conference/ })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Add conference' })
  await expect(dialog.getByRole('searchbox', { name: 'Search conferences' })).toBeVisible()
  return dialog
}

const results = (dialog: Locator): Locator =>
  dialog.getByRole('list', { name: 'Search results' }).getByRole('listitem')

const measure = async (page: Page): Promise<PickerMeasurement> => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await settle(page)
  return page.evaluate(measurePicker)
}

test.beforeEach(async () => {
  launched = await launchApp()
  await waitForShell(launched.page)
  await seedFeed(launched)
})

test.afterEach(async () => {
  await launched?.close()
})

for (const size of WINDOWS) {
  test(`every picker row keeps its Add button inside the dialog at ${size.width}x${size.height}`, async () => {
    const { page } = launched
    const reached = await resizeWindow(launched, size)
    const where = `window ${reached.width}x${reached.height}`
    // Measure before anything is clicked inside the dialog: Playwright scrolls an element into
    // reach before it clicks, which would drag a clipped dialog sideways and hide the problem.
    const dialog = await openPicker(page)

    await expect(results(dialog)).toHaveCount(ROUNDS)
    const everything = await measure(page)
    expect(everything.rows).toHaveLength(ROUNDS)
    expect(everything.problems, `all ${ROUNDS} rounds, ${where}`).toEqual([])

    // The owner's search: three SIGGRAPH rounds, each with a 99 to 110 character title.
    await dialog.getByRole('searchbox', { name: 'Search conferences' }).fill('siggra')
    await expect(results(dialog)).toHaveCount(SIGGRAPH_ROUNDS)
    const siggraph = await measure(page)
    expect(siggraph.rows).toHaveLength(SIGGRAPH_ROUNDS)
    expect(siggraph.problems, `"siggra", ${where}`).toEqual([])

    expect(launched.pageErrors).toEqual([])
  })
}

test('a search text with no break opportunity wraps instead of widening the dialog', async () => {
  const { page } = launched
  const reached = await resizeWindow(launched, WINDOWS[0])
  const dialog = await openPicker(page)

  // "Nothing matches “…”." repeats what was typed. A pasted token (a link, a DOI, an id) has nowhere
  // to break, and while the line could not wrap it ran off the dialog edge like a long title did.
  const query = 'x'.repeat(220)
  await dialog.getByRole('searchbox', { name: 'Search conferences' }).fill(query)
  await expect(dialog.getByText('Nothing matches')).toBeVisible()
  await expect(results(dialog)).toHaveCount(0)
  const empty = await measure(page)
  expect(
    empty.problems,
    `a ${query.length}-character query, window ${reached.width}x${reached.height}`
  ).toEqual([])
  expect(launched.pageErrors).toEqual([])
})

test('Add puts a long-titled conference on the board', async () => {
  const { page } = launched
  await resizeWindow(launched, WINDOWS[1])
  const dialog = await openPicker(page)
  await dialog.getByRole('searchbox', { name: 'Search conferences' }).fill('siggra')
  await expect(results(dialog)).toHaveCount(SIGGRAPH_ROUNDS)

  // Rendered is not enough: a button far outside the dialog still counts as "visible". The whole
  // button has to be inside the window, and only then is it clicked.
  const add = dialog.getByRole('button', { name: `Add ${SIGGRAPH_DEADLINE}`, exact: true })
  await expect(add).toBeInViewport({ ratio: 1 })
  await add.click()
  const added = dialog.getByRole('button', { name: `Remove ${SIGGRAPH_DEADLINE}`, exact: true })
  await expect(added).toContainText('Added')

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const board = page.getByRole('list', { name: 'My conferences' })
  await expect(board.getByRole('button', { name: SIGGRAPH_DEADLINE, exact: true })).toBeVisible()
  const followed = await page.evaluate(() => window.api.invoke('conferences:listFollowed'))
  expect(followed.map((item) => item.title)).toEqual([SIGGRAPH_DEADLINE])
  expect(launched.pageErrors).toEqual([])
})
