import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  formatOffset,
  instantToWallTime,
  todayInZone,
  wallTimeToInstant
} from '../../src/shared/dates'
import { launchApp, settle, waitForShell } from './helpers/launchApp'

test('today picks one task, fits it before a meeting and adapts when income reaches the goal', async () => {
  const launched = await launchApp()
  const { app, page } = launched
  try {
    await waitForShell(page)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1320, 820))
    // Make this instant local noon without changing the machine clock. Leave two minutes
    // of slack so the rounded 30-minute opening survives a minute boundary.
    const now = new Date(Date.now())
    const timezone = formatOffset(720 - now.getUTCHours() * 60 - now.getUTCMinutes())
    const date = todayInZone(timezone, now.toISOString())
    const original = 'Update the research notes'
    const proposal = 'Send the project proposal'
    await page.evaluate(
      async ({ timezone, date, startAt, endAt, original }) => {
        await window.api.invoke('settings:update', { timezone, clock: '24h', theme: 'light' })
        await window.api.invoke('settings:updateUi', { lastPage: 'todos' })
        await window.api.invoke('calendar:createEvent', {
          title: 'Lab meeting',
          category: 'meeting',
          allDay: false,
          timezone,
          startAt,
          endAt
        })
        await window.api.invoke('todos:create', { title: original, dueDate: date })
        await window.api.invoke('money:create', {
          kind: 'income',
          currency: 'USD',
          amountCents: 32500,
          note: 'Consulting',
          date
        })
      },
      {
        timezone,
        date,
        original,
        startAt: wallTimeToInstant(date + 'T12:32:00', timezone),
        endAt: wallTimeToInstant(date + 'T13:30:00', timezone)
      }
    )
    await page.reload()
    await waitForShell(page)
    const plan = page.getByRole('region', { name: "Today's focus plan" })
    const configure = plan.getByRole('button', { name: "Today's plan options" })
    const options = page.getByRole('dialog', { name: "Today's plan options" })
    const screenshots = resolve('tests/e2e/__screenshots__')
    mkdirSync(screenshots, { recursive: true })
    const capture = async (name: string): Promise<void> => {
      await page.mouse.move(2, 2)
      await settle(page)
      await page.screenshot({ path: resolve(screenshots, name), scale: 'css' })
    }
    await expect(plan).toContainText(original)
    await configure.click()
    await options.getByRole('radio', { name: '60 min' }).click()
    await expect(options.getByRole('radio', { name: '60 min' })).toBeChecked()
    await options.getByRole('button', { name: 'Set income goal' }).click()
    const goal = page.getByRole('dialog', { name: 'Monthly income goal' })
    await goal.getByLabel('Amount').fill('1000')
    await goal.getByRole('button', { name: 'Save goal' }).click()
    await expect(goal).toBeHidden()

    await configure.click()
    await expect(options).toContainText('$325.00 of $1,000.00')
    await options.getByRole('button', { name: 'Add an income to-do' }).click()
    const form = page.getByRole('dialog', { name: 'Add to-do' })
    await expect(form.getByLabel(/Due date/)).toHaveValue(date)
    await expect(form.getByLabel('Supports income goal')).toBeChecked()
    await form.getByLabel('Task').fill(proposal)
    await form.getByRole('button', { name: 'Add to-do' }).click()
    await expect(form).toBeHidden()
    await expect(plan).toContainText(proposal)
    await expect(plan).toContainText('Income goal')
    await expect(plan).toContainText('Now · 30 min')
    await capture('today-ready.png')
    await configure.click()
    await expect(options).toContainText(proposal)
    await capture('today-options.png')
    await page.keyboard.press('Escape')
    await expect(options).toBeHidden()

    await plan.getByRole('button', { name: 'Start focus' }).click()
    const timer = page.getByRole('timer', { name: 'Focus time' })
    await expect(timer).toBeVisible()
    const [active] = await page.evaluate(() => window.api.invoke('focus:list'))
    expect(active.title).toBe(proposal)
    const end = new Date(Date.parse(active.startedAt) + 30 * 60_000).toISOString()
    await expect(plan).toContainText('Until ' + instantToWallTime(end, timezone).time)
    await capture('today-focus.png')
    await plan.getByRole('button', { name: 'Mark done' }).click()
    await expect(timer).toBeHidden()
    const [finished] = await page.evaluate(() => window.api.invoke('focus:list'))
    expect(finished.endedAt).toBeTruthy()
    await expect(plan).toContainText(original)
    const saved = await page.evaluate(() => window.api.invoke('todos:list'))
    expect(saved.find((task) => task.title === proposal)).toMatchObject({
      completedAt: expect.any(String),
      incomeRelated: true
    })

    const followUp = 'Follow up with the client'
    await page.evaluate(
      ({ date, title }) =>
        window.api.invoke('todos:create', {
          title,
          dueDate: date,
          incomeRelated: true
        }),
      { date, title: followUp }
    )
    await expect(plan).toContainText(followUp)
    await page.evaluate(
      (date) =>
        window.api.invoke('money:create', {
          kind: 'income',
          currency: 'USD',
          amountCents: 67500,
          note: 'Design work',
          date
        }),
      date
    )
    await expect(plan).toContainText(original)
    await configure.click()
    await expect(options).toContainText('$1,000.00 of $1,000.00')
    await page.keyboard.press('Escape')
    await plan.getByRole('button', { name: "Hide today's plan" }).click()
    await expect(plan).toBeHidden()
    await page.getByRole('button', { name: "Show today's plan" }).click()
    await expect(plan).toContainText(original)
    const time = plan.getByRole('button', { name: /Now ·/ })
    await time.click()
    const board = page.locator('.fc-timeGridDay-view')
    await expect(board).toBeVisible()
    await expect(board.getByText('Lab meeting')).toBeVisible()
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(board.getByText('Lab meeting')).toBeHidden()
    await time.click()
    await expect(board.getByText('Lab meeting')).toBeVisible()
    expect(launched.pageErrors).toEqual([])
    expect(launched.consoleErrors).toEqual([])
  } finally {
    await launched.close()
  }
})
