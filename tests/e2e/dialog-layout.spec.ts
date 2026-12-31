import { expect, test, type Locator } from '@playwright/test'
import { OFFICIAL_FEED_URLS } from '../../src/shared/constants/hosts'
import { launchApp, settle, waitForShell, type LaunchedApp } from './helpers/launchApp'

/**
 * A destructive confirm is a grid dialog like the "Add conference" picker (conference-picker.spec.ts)
 * and it broke the same way. Its title holds a name the owner chose or imported, and a name with no
 * break opportunity (a feed file name with underscores, a pasted link) stretched the dialog's implicit
 * grid column to its full width. The confirm had no overflow of its own, so both buttons ended up
 * beside the panel, far outside the window, and nothing could be removed. jsdom has no layout, hence
 * this measures boxes in Chromium (Decision 71).
 */

const LABEL = 'university_phd_conference_deadlines_2026_2027_all_departments_ranks_a_star_and_a'

let launched: LaunchedApp

test.beforeEach(async () => {
  launched = await launchApp()
  await waitForShell(launched.page)
})

test.afterEach(async () => {
  await launched?.close()
})

/**
 * Runs inside the page. Lists every way the open confirm lets something leave its panel or the
 * window: a button outside the panel, a button that a click would not reach, any element that sticks
 * out of the panel (the unbroken title included), and content hidden beyond the panel's own edge.
 */
const measureConfirm = (panel: HTMLElement): string[] => {
  const EPS = 1 // sub-pixel rounding
  const problems: string[] = []
  const box = panel.getBoundingClientRect()
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const px = (value: number): number => Math.round(value)

  if (box.left < -EPS || box.right > viewport.width + EPS) {
    problems.push(
      `the panel (x ${px(box.left)}–${px(box.right)}) does not fit the ${viewport.width} px window`
    )
  }
  if (panel.scrollWidth > panel.clientWidth + EPS) {
    problems.push(
      `the panel hides content: scrollWidth ${panel.scrollWidth} > ${panel.clientWidth}`
    )
  }
  const buttons = [...panel.querySelectorAll<HTMLElement>('button')].filter(
    (button) => !button.closest('.sr-only')
  )
  if (buttons.length < 2)
    problems.push(`expected Cancel and Remove, found ${buttons.length} button(s)`)
  for (const button of buttons) {
    const rect = button.getBoundingClientRect()
    const name = (button.textContent ?? '').trim()
    if (rect.left < box.left - EPS || rect.right > box.right + EPS) {
      problems.push(
        `"${name}" spans x ${px(rect.left)}–${px(rect.right)}, panel x ${px(box.left)}–${px(box.right)}`
      )
    }
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (!hit || !button.contains(hit)) problems.push(`a click at the centre of "${name}" misses it`)
  }
  const stray = [...panel.querySelectorAll<HTMLElement>('*')].filter((element) => {
    if (element.closest('.sr-only')) return false
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.right > box.right + EPS
  })
  if (stray.length > 0) {
    const names = stray.slice(0, 3).map((element) => `<${element.tagName.toLowerCase()}>`)
    problems.push(`${stray.length} element(s) stick out of the panel: ${names.join(', ')}`)
  }
  return problems
}

const openRemoveConfirm = async ({ page }: LaunchedApp, label: string): Promise<Locator> => {
  // The label is what the confirm names; adding a subscription never fetches the feed.
  await page.evaluate(
    ({ url, label }) =>
      window.api.invoke('conferences:addSubscription', {
        url,
        kind: 'official',
        language: 'en',
        filters: {},
        label
      }),
    { url: OFFICIAL_FEED_URLS.en, label }
  )
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button')
    .filter({ hasText: 'Settings' })
    .click()
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Conference Subscriptions' })
    .click()
  await page.getByRole('button', { name: `Remove ${label}`, exact: true }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm.getByRole('heading', { name: `Remove “${label}”?` })).toBeVisible()
  return confirm
}

test('a confirm whose title holds an unbreakable name keeps both buttons inside its panel', async () => {
  const { page } = launched
  const confirm = await openRemoveConfirm(launched, LABEL)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await settle(page)

  expect(await confirm.evaluate(measureConfirm), `confirm for "${LABEL}"`).toEqual([])
  // Cancel is reachable and closes it; nothing was removed by looking at it.
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  const remaining = await page.evaluate(() => window.api.invoke('conferences:listSubscriptions'))
  expect(remaining.map((subscription) => subscription.label)).toEqual([LABEL])
  expect(launched.pageErrors).toEqual([])
})

test('a 500-character name keeps actions reachable in the smallest window', async () => {
  const { app, page } = launched
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(960, 640)
  )
  const confirm = await openRemoveConfirm(launched, 'W'.repeat(500))
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await settle(page)

  await expect(confirm).toBeInViewport({ ratio: 1 })
  const scrollDistance = await confirm.evaluate((panel) => {
    panel.scrollTop = panel.scrollHeight
    return panel.scrollTop
  })
  expect(scrollDistance).toBeGreaterThan(0)
  expect(await confirm.evaluate(measureConfirm)).toEqual([])
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  expect(launched.pageErrors).toEqual([])
})
