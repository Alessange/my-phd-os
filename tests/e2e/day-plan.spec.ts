import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { addDays, todayInZone } from '../../src/shared/dates'
import { launchApp, settle, waitForShell, type LaunchedApp } from './helpers/launchApp'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const screenshots = resolve('tests/e2e/__screenshots__')
let launched: LaunchedApp
test.beforeEach(async () => {
  launched = await launchApp()
  await waitForShell(launched.page)
  mkdirSync(screenshots, { recursive: true })
})
test.afterEach(async () => {
  await launched.close()
})

test('plan on a selected day, focus across pages, finish, and review by milestone', async () => {
  const { page } = launched
  const today = todayInZone('system', new Date().toISOString())
  const next = addDays(today, 1)
  await page.evaluate(async () => {
    await window.api.invoke('milestones:create', {
      title: 'Research prototype',
      category: 'research',
      startAt: new Date().toISOString(),
      targetAt: new Date(Date.now() + 30 * 86400000).toISOString()
    })
  })
  await page.keyboard.press(mod + '+6')
  await page.getByRole('radio', { name: 'Day' }).click()
  await page.getByRole('button', { name: 'Next day' }).click()
  await page.keyboard.press(mod + '+t')
  const form = page.getByRole('dialog', { name: 'Add to-do' })
  await expect(form.getByLabel(/Due date/)).toHaveValue(next)
  await form.getByLabel('Task').fill('Run a pilot study')
  await form.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Research prototype' }).click()
  await form.getByRole('button', { name: 'Add to-do' }).click()
  await expect(form).toBeHidden()
  const task = page.getByRole('checkbox', { name: 'Run a pilot study' })
  await expect(task).toBeVisible()
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(task).toBeHidden()
  await page.getByRole('button', { name: 'Choose a date' }).click()
  await page.getByLabel('Plan date').fill(next)
  await page.getByRole('button', { name: 'Go', exact: true }).click()
  await expect(task).toBeVisible()
  await page.getByRole('button', { name: 'Start focus on Run a pilot study' }).click()
  const clock = page.getByRole('timer', { name: 'Focus time' })
  await expect(clock).toBeVisible()
  await page.keyboard.press(mod + '+7')
  await expect(clock).toBeVisible()
  await page.getByRole('button', { name: 'Stop focus' }).click()
  await expect(clock).toBeHidden()
  await page.keyboard.press(mod + '+6')
  await page.getByRole('radio', { name: 'Day' }).click()
  await page.getByRole('button', { name: 'Next day' }).click()
  await page.getByRole('button', { name: 'Start focus on Run a pilot study' }).click()
  await expect(clock).toBeVisible()
  await task.click()
  await expect(clock).toBeHidden()
  await expect(page.getByText('1 of 1 done')).toBeVisible()
  await page.getByRole('radio', { name: 'Week' }).click()
  await expect(page.getByRole('table').getByText('Run a pilot study')).toBeVisible()
  await expect(page.getByText(/2 sessions/)).toBeVisible()
  await page.getByRole('button', { name: 'Add next step' }).click()
  await expect(form.getByRole('combobox')).toHaveText('Research prototype')
  await expect(form.getByLabel(/Due date/)).toHaveValue(today)
  await form.getByLabel('Task').fill('Review the pilot results')
  await form.getByLabel('Task').press('Enter')
  await expect(form).toBeHidden()
  await page.getByRole('radio', { name: 'Day' }).click()
  await expect(page.getByRole('main').getByText('Review the pilot results')).toBeVisible()
  await settle(page)
  await page.screenshot({ path: resolve(screenshots, 'day-plan.png'), scale: 'css' })
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('record income and spending in cents, then review daily totals', async () => {
  const { page } = launched
  await page.keyboard.press(mod + '+7')
  await expect(page.locator('main h1')).toHaveText('Money')
  for (const [kind, value, note] of [
    ['Income', '750.50', 'Design project'],
    ['Expense', '24.93', 'Printing']
  ]) {
    await page.keyboard.press(mod + '+n')
    const form = page.getByRole('dialog', { name: 'Add entry' })
    await form.getByRole('radio', { name: kind }).click()
    await form.getByLabel('Amount').fill(value)
    await form.getByLabel(/Note/).fill(note)
    await form.getByRole('button', { name: 'Add entry' }).click()
    await expect(form).toBeHidden()
  }
  await page.getByRole('radio', { name: 'Day' }).click()
  await expect(page.getByText('$725.57', { exact: true })).toBeVisible()
  await settle(page)
  await page.screenshot({ path: resolve(screenshots, 'money-entries.png'), scale: 'css' })
  await page.getByRole('button', { name: /Delete Printing/ }).click()
  await page.getByRole('button', { name: 'Delete entry' }).click()
  await expect(page.getByText('Printing', { exact: true })).toBeHidden()
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})
