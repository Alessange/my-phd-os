import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { addDays, todayInZone } from '../../src/shared/dates'
import { launchApp, waitForShell, settle, type LaunchedApp } from './helpers/launchApp'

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

test('capture, complete and reopen a task, find and edit it across a restart, then delete it', async () => {
  const { page, userDataDir } = launched
  const title = 'Check the submission files'
  await page.keyboard.press(mod + '+t')
  const form = page.getByRole('dialog', { name: 'Add to-do' })
  await expect(form.getByLabel('Task')).toBeFocused()
  await form.getByLabel('Task').fill(title)
  await form.getByRole('button', { name: 'Today' }).click()
  await settle(page)
  await page.screenshot({ path: resolve(screenshots, 'todo-capture.png') })
  await form.getByLabel('Task').press('Enter')
  await expect(form).toBeHidden()
  await expect(page.locator('main h1')).toHaveText('Calendar')
  await launched.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1260, 750)
  )
  const checkbox = page.getByRole('checkbox', { name: title })
  await expect(checkbox).toBeVisible()
  await checkbox.click()
  await expect(checkbox).toBeHidden()
  await page.keyboard.press(mod + '+6')
  await expect(page.locator('main h1')).toHaveText('To-dos')
  await page.getByRole('radio', { name: 'Completed · 1' }).click()
  await checkbox.click()
  await expect(page.getByRole('radio', { name: 'Open · 1' })).toBeVisible()
  await launched.close({ keepUserData: true })
  launched = await launchApp({ userDataDir })
  const next = launched.page
  await waitForShell(next)
  await next.keyboard.press(mod + '+k')
  await next.getByRole('combobox', { name: 'Search commands' }).fill('submission files')
  await expect(next.getByRole('option', { name: new RegExp(title) })).toBeVisible()
  await next.keyboard.press('Enter')
  const edit = next.getByRole('dialog', { name: 'Edit to-do' })
  await edit.getByLabel('Task').fill('Check supplementary figures')
  await edit.getByRole('button', { name: 'No date' }).click()
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await expect(edit).toBeHidden()
  await next
    .getByRole('region', { name: 'No date' })
    .getByText('Check supplementary figures')
    .click()
  await edit.getByRole('button', { name: 'Delete' }).click()
  await next.getByRole('alertdialog').getByRole('button', { name: 'Delete to-do' }).click()
  await expect(next.getByText('No to-dos yet.')).toBeVisible()
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('ordered sections, one-click reschedule and undo, day and night layouts', async () => {
  const { page, app } = launched
  const today = todayInZone('system', new Date().toISOString())
  const tasks = [
    { title: 'Send the revised abstract', dueDate: addDays(today, -2) },
    { title: 'Check the camera-ready figures', dueDate: today },
    { title: 'Update CV and publication list', dueDate: today },
    { title: 'Follow up on the research internship', dueDate: addDays(today, 1) },
    { title: 'Book a room for the reading group', dueDate: addDays(today, 4) },
    { title: 'Read the reviewer notes' }
  ]
  await page.evaluate(async (items) => {
    for (const t of items) await window.api.invoke('todos:create', t)
  }, tasks)
  await page.keyboard.press(mod + '+6')
  await expect(page.getByRole('main').getByText(tasks[0].title)).toBeVisible()
  await expect(page.locator('main h2')).toHaveText(['Overdue', 'Today', 'Upcoming', 'No date'])
  await page.mouse.move(0, 0)
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((value) => window.api.invoke('settings:update', { theme: value }), theme)
    await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
    await settle(page)
    await page.screenshot({ path: resolve(screenshots, `todo-list-${theme}.png`) })
  }
  await page.getByRole('button', { name: 'Move “Send the revised abstract” to tomorrow' }).click()
  await expect(page.getByRole('heading', { name: 'Overdue' })).toBeHidden()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('heading', { name: 'Overdue' })).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 640))
  await page.keyboard.press(mod + '+n')
  const form = page.getByRole('dialog', { name: 'Add to-do' })
  await form.getByLabel('Task').fill('x'.repeat(500))
  await form.getByLabel('Task').press('Enter')
  await expect(form).toBeHidden()
  await expect(page.getByRole('checkbox', { name: 'x'.repeat(500) })).toBeVisible()
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})
