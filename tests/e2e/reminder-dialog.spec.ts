import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { ReminderLink, ReminderTarget } from '../../src/shared/ipc/channels/reminders'
import { launchApp, settle, waitForShell, type LaunchedApp } from './helpers/launchApp'

test.skip(process.platform !== 'darwin', 'Apple Reminders is only offered on macOS')

let launched: LaunchedApp
interface MockState {
  reminderCalls: Array<'lists' | ReminderLink | ReminderTarget | { listId: string }>
}

test.beforeEach(async () => {
  launched = await launchApp()
  // Replace all reminder IPC handlers *before* driving the UI. The real Reminders app, accounts
  // and permissions are never used. Only to-dos and deadlines use the temporary database.
  await launched.app.evaluate(({ ipcMain }) => {
    for (const name of ['links', 'lists', 'test', 'save', 'cancel']) {
      ipcMain.removeHandler('reminders:' + name)
    }
    const state = globalThis as unknown as MockState
    state.reminderCalls = []
    let saved: ReminderLink | undefined
    ipcMain.handle('reminders:links', () => (saved ? [saved] : []))
    ipcMain.handle('reminders:lists', () => {
      state.reminderCalls.push('lists')
      return [
        { id: 'local', account: 'On My Mac', name: 'Reminders', isDefault: true },
        { id: 'research', account: 'iCloud', name: 'Research', isDefault: false }
      ]
    })
    ipcMain.handle('reminders:test', (_, request: { listId: string }) => {
      state.reminderCalls.push(request)
      return { at: '2099-06-16T12:59:00.000Z' }
    })
    ipcMain.handle('reminders:save', (_, request: ReminderLink) => {
      state.reminderCalls.push(request)
      saved = request
      return request
    })
    ipcMain.handle('reminders:cancel', (_, target: ReminderTarget) => {
      state.reminderCalls.push(target)
      saved = undefined
      return { ok: true }
    })
  })
  await waitForShell(launched.page)
  await launched.page.evaluate(() =>
    window.api.invoke('settings:update', { theme: 'light', timezone: 'UTC', dateFormat: 'iso' })
  )
  await launched.page.reload()
  await waitForShell(launched.page)
})

test.afterEach(async () => {
  await launched?.close()
})

const calls = (): Promise<MockState['reminderCalls']> =>
  launched.app.evaluate(() => (globalThis as unknown as MockState).reminderCalls)

async function selectList(page: Page, dialog: Locator): Promise<void> {
  const list = dialog.getByRole('combobox', { name: 'Reminders list' })
  const button = dialog.getByRole('button', { name: 'Set reminder' })
  await expect(list).toHaveText('Choose an iCloud list for iPhone')
  await expect(button).toBeDisabled()
  await list.click()
  await page.getByRole('option', { name: 'iCloud · Research' }).click()
  await expect(list).toHaveText('iCloud · Research')
  await expect(button).toBeEnabled()
  expect(await calls()).toEqual(['lists'])
}

test('quick capture saves a to-do before explicitly setting and turning off an Apple reminder', async () => {
  const { page } = launched
  const title = 'Review the revised manuscript'
  await page.keyboard.press('Meta+6')
  await expect(page.locator('main h1')).toHaveText('To-dos')
  await page.keyboard.press('Meta+t')
  const form = page.getByRole('dialog', { name: 'Add to-do' })
  await form.getByLabel('Task').fill(title)
  await form.getByRole('button', { name: 'Tomorrow' }).click()
  const dueDate = await form.getByLabel('Due date (optional)').inputValue()
  const optIn = form.getByRole('checkbox', { name: 'Set an Apple reminder after saving' })
  await expect(optIn).not.toBeChecked()
  await optIn.check()
  expect(await calls()).toEqual([])
  await form.getByRole('button', { name: 'Save and continue' }).click()

  const dialog = page.getByRole('dialog', { name: 'Apple Reminders' })
  await expect(dialog.getByText(title, { exact: true })).toBeVisible()
  const [todo] = await page.evaluate(() => window.api.invoke('todos:list'))
  expect(todo).toMatchObject({ title, dueDate })
  await expect(dialog.getByLabel(/Remind me/)).toHaveValue(dueDate + 'T09:00')
  await selectList(page, dialog)

  await page.mouse.move(0, 0)
  await settle(page)
  const screenshots = resolve('tests/e2e/__screenshots__')
  mkdirSync(screenshots, { recursive: true })
  await page.screenshot({ path: resolve(screenshots, 'reminder-dialog.png') })

  const save = dialog.getByRole('button', { name: 'Set reminder' })
  await save.click()
  await expect(dialog).toBeHidden()
  const target = { kind: 'todo', id: todo.id }
  const request = { ...target, listId: 'research', at: dueDate + 'T09:00:00.000Z' }
  expect(await calls()).toEqual(['lists', request])

  await page.getByRole('button', { name: 'Review Apple reminder for ' + title }).click()
  await expect(dialog.getByRole('combobox', { name: 'Reminders list' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Turn off reminder' }).click()
  await expect(dialog).toBeHidden()
  expect(await calls()).toEqual(['lists', request, 'lists', target])
  await expect(page.getByRole('button', { name: 'Set Apple reminder for ' + title })).toBeVisible()
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('a personal deadline found through the palette keeps exact seconds for a one-hour alert', async () => {
  const { page } = launched
  const deadline = await page.evaluate(() =>
    window.api.invoke('personalDeadlines:create', {
      title: 'Doctoral fellowship submission',
      category: 'scholarship',
      trackingStartAt: new Date().toISOString(),
      deadlineAt: '2099-06-16T23:59:59.000Z',
      timezone: 'UTC'
    })
  )
  await page.keyboard.press('Meta+k')
  await page.getByRole('combobox', { name: 'Search commands' }).fill('fellowship')
  await page.getByRole('option', { name: new RegExp(deadline.title) }).click()
  const open = page.getByRole('button', { name: 'Set Apple reminder', exact: true })
  await expect(open).toBeVisible()
  expect(await calls()).toEqual([])
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Apple Reminders' })
  await selectList(page, dialog)
  const save = dialog.getByRole('button', { name: 'Set reminder' })
  const time = dialog.getByLabel(/Remind me/)
  await time.fill('2099-06-17T00:00')
  await expect(save).toBeDisabled()
  await expect(dialog.getByRole('alert')).toHaveText('Choose a time at or before the deadline.')
  await dialog.getByRole('button', { name: '1 h before', exact: true }).click()
  await expect(time).toHaveValue('2099-06-16T22:59')
  expect(await calls()).toEqual(['lists'])
  await save.click()
  await expect(dialog).toBeHidden()
  expect(await calls()).toEqual([
    'lists',
    {
      kind: 'personal',
      id: deadline.id,
      listId: 'research',
      at: '2099-06-16T22:59:59.000Z'
    }
  ])
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('settings checks iCloud access on demand and verifies a single test reminder', async () => {
  const { page } = launched
  await page.keyboard.press('Meta+5')
  const check = page.getByRole('button', { name: 'Check connection' })
  await expect(check).toBeInViewport()
  expect(await calls()).toEqual([])
  await check.click()
  await expect(page.getByRole('combobox', { name: 'iCloud test list' })).toHaveText('Research')
  expect(await calls()).toEqual(['lists'])
  await page.getByRole('button', { name: 'Send test' }).click()
  await expect(page.getByText(/Verified in Apple Reminders on this Mac/)).toBeVisible()
  expect(await calls()).toEqual(['lists', { listId: 'research' }])
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})
