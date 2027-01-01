import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Rectangle } from 'electron'
import { addDays, formatOffset, todayInZone } from '../../src/shared/dates'
import { launchApp, settle, waitForShell, type LaunchedApp } from './helpers/launchApp'

const screenshots = resolve('tests/e2e/__screenshots__')
let launched: LaunchedApp

test.beforeEach(async () => {
  launched = await launchApp()
  await waitForShell(launched.page)
  await launched.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(960, 640)
  )
})

test.afterEach(async () => {
  await launched.close()
})

const windowState = (): Promise<Rectangle & { floating: boolean; resizable: boolean }> =>
  launched.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    return { ...win.getBounds(), floating: win.isAlwaysOnTop(), resizable: win.isResizable() }
  })

const tabSize = { width: 216, height: 52, floating: true, resizable: false }
const listSize = { ...tabSize, width: 320 }

test('the floating tab reveals only today’s to-dos on hover and folds away on leave', async () => {
  const { page } = launched
  // Set the app to local noon so all fixture dates stay stable across midnight.
  const now = new Date()
  const timezone = formatOffset(720 - now.getUTCHours() * 60 - now.getUTCMinutes())
  const today = todayInZone(timezone, now.toISOString())
  const title = 'Review the experiment results and prepare figures for the lab meeting'
  await page.evaluate(
    async ({ timezone, today, tomorrow, yesterday, title }) => {
      await window.api.invoke('settings:update', { timezone, theme: 'light' })
      await window.api.invoke('todos:create', { title, dueDate: today })
      await window.api.invoke('todos:create', {
        title: 'Send the revised abstract',
        dueDate: today
      })
      await window.api.invoke('todos:create', { title: 'Book a study room', dueDate: today })
      await window.api.invoke('todos:create', { title: 'Tomorrow task', dueDate: tomorrow })
      await window.api.invoke('todos:create', { title: 'Overdue task', dueDate: yesterday })
      await window.api.invoke('todos:create', { title: 'Undated task' })
    },
    { timezone, today, tomorrow: addDays(today, 1), yesterday: addDays(today, -1), title }
  )
  await page.reload()
  await waitForShell(page)
  const normal = await windowState()
  const mini = page.getByRole('button', { name: 'Mini mode' })
  const tab = page.getByRole('button', { name: /Show today.s to-dos/i })
  const list = page.getByRole('region', { name: 'Today’s to-dos' })
  const restore = page.getByRole('button', { name: 'Restore full window' })
  const capture = async (file: string): Promise<void> => {
    mkdirSync(screenshots, { recursive: true })
    await settle(page)
    await page.screenshot({ path: resolve(screenshots, file), scale: 'css' })
  }

  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(mini).toBeInViewport({ ratio: 1 })
  await mini.click()
  await expect.poll(windowState).toMatchObject(tabSize)
  const collapsed = await windowState()
  await expect(tab).toBeInViewport({ ratio: 1 })
  await expect(tab).toContainText('3 left')
  await expect(restore).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden()
  await expect(page.getByRole('button', { name: /Start focus/ })).toBeHidden()
  await capture('mini-window.png')

  await tab.hover()
  await expect.poll(windowState).toMatchObject({ ...listSize, height: 286 })
  await expect(list).toBeVisible()
  await expect(list.getByRole('checkbox')).toHaveCount(3)
  await expect(list).not.toContainText(/Tomorrow task|Overdue task|Undated task/)
  await expect(page.getByRole('button', { name: /Start focus/ })).toBeHidden()
  const checkbox = list.getByRole('checkbox', { name: title })
  await checkbox.click()
  await expect(checkbox).toBeChecked()
  await expect(tab).toContainText('2 left')
  await expect(list.getByRole('checkbox')).toHaveCount(3)
  await capture('mini-window-list.png')
  await checkbox.click()
  await expect(checkbox).not.toBeChecked()
  await expect(tab).toContainText('3 left')
  await page.mouse.move(-10, -10)
  await expect.poll(windowState).toEqual(collapsed)

  await restore.click()
  await expect.poll(windowState).toEqual(normal)
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
  await mini.click()
  await expect.poll(windowState).toMatchObject(tabSize)
  await tab.hover()
  await page.getByRole('button', { name: 'Add to-do for today' }).click()
  const form = page.getByRole('dialog', { name: 'Add to-do' })
  await expect(form.getByLabel(/Due date/)).toHaveValue(today)
  await expect.poll(windowState).toEqual(normal)
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('mini mode hides an active timer and restores the full app for keyboard commands', async () => {
  const { page } = launched
  await page.evaluate(async () => {
    const task = await window.api.invoke('todos:create', { title: 'Check the references' })
    await window.api.invoke('focus:start', { todoId: task.id })
  })
  await page.reload()
  await waitForShell(page)
  const timer = page.getByRole('timer', { name: 'Focus time' })
  await expect(timer).toBeVisible()
  const normal = await windowState()
  const mini = page.getByRole('button', { name: 'Mini mode' })
  await mini.click()
  await expect.poll(windowState).toMatchObject(tabSize)
  await expect(timer).toBeHidden()
  await page.getByRole('button', { name: /Show today.s to-dos/i }).hover()
  await expect.poll(windowState).toMatchObject({ ...listSize, height: 166 })
  await expect(page.getByText('Nothing planned for today.')).toBeVisible()
  await expect(timer).toBeHidden()
  await expect(page.getByRole('button', { name: 'Stop focus' })).toBeHidden()
  await page.keyboard.press('Escape')
  await expect.poll(windowState).toEqual(normal)
  await expect(timer).toBeVisible()
  await mini.click()
  await expect.poll(windowState).toMatchObject(tabSize)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await expect.poll(windowState).toEqual(normal)
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('quitting from the corner reopens the original full window', async () => {
  const { page, userDataDir } = launched
  const normal = await windowState()
  await page.getByRole('button', { name: 'Mini mode' }).click()
  await expect.poll(windowState).toMatchObject(tabSize)
  await launched.close({ keepUserData: true })
  launched = await launchApp({ userDataDir })
  await waitForShell(launched.page)
  await expect.poll(windowState).toEqual(normal)
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('start in mini mode remembers the tab position separately from the list and full window', async () => {
  const normal = await windowState()
  const restart = async (): Promise<void> => {
    const { userDataDir } = launched
    expect(launched.pageErrors).toEqual([])
    expect(launched.consoleErrors).toEqual([])
    await launched.close({ keepUserData: true })
    launched = await launchApp({ userDataDir })
  }
  const toggleStartup = async (enabled: boolean): Promise<void> => {
    const toggle = launched.page.getByRole('switch', { name: 'Start in mini mode' })
    await expect(toggle).toBeChecked({ checked: !enabled })
    await toggle.click()
    await expect(toggle).toBeChecked({ checked: enabled })
    await expect
      .poll(() =>
        launched.page.evaluate(
          async () => (await window.api.invoke('settings:get')).settings.startInMiniMode
        )
      )
      .toBe(enabled)
  }
  const moveTab = (inset: number): Promise<Rectangle> =>
    launched.app.evaluate(({ BrowserWindow, screen }, inset) => {
      const win = BrowserWindow.getAllWindows()[0]
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      // Keep the real cursor outside the saved tab so startup cannot trigger hover.
      const y = area.y + (Math.abs(screen.getCursorScreenPoint().y - area.y) < 100 ? 120 : 24)
      win.setPosition(area.x + area.width - win.getBounds().width - inset, y)
      return win.getBounds()
    }, inset)
  const expectTab = async (position: Rectangle): Promise<void> => {
    const tab = launched.page.getByRole('button', { name: /Show today.s to-dos/i })
    await expect(tab).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(windowState).toEqual({ ...position, ...tabSize })
  }
  const restore = async (): Promise<void> => {
    await launched.page.keyboard.press('Escape')
    await waitForShell(launched.page)
    await expect.poll(windowState).toEqual(normal)
  }

  await launched.page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await launched.page.getByRole('button', { name: 'Settings', exact: true }).click()
  await toggleStartup(true)
  await launched.page.getByRole('button', { name: 'Mini mode' }).click()
  await expect.poll(windowState).toMatchObject(tabSize)
  const first = await moveTab(24)
  await launched.page.getByRole('button', { name: /Show today.s to-dos/i }).press('Enter')
  await expect.poll(windowState).toMatchObject({ ...listSize, height: 166 })
  await restart()
  await expectTab(first)
  await restore()
  await launched.page.getByRole('button', { name: 'Mini mode' }).click()
  await expectTab(first)

  // Restore before the normal move debounce can fire, then quit from the full window.
  const second = await moveTab(160)
  await restore()
  expect(second.x).not.toBe(first.x)
  await restart()
  await expectTab(second)
  await restore()
  await toggleStartup(false)
  await restart()
  await waitForShell(launched.page)
  await expect.poll(windowState).toEqual(normal)
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})

test('keyboard access, scrolling and editing work from the upper left corner', async () => {
  const { page } = launched
  const title = 'Review bilingual notes · 核对今天讨论的实验细节和数据记录'
  await page.evaluate(
    async ({ title, today }) => {
      await window.api.invoke('settings:update', { theme: 'dark', timezone: 'UTC' })
      await window.api.invoke('todos:create', { title, dueDate: today })
      for (let i = 0; i < 10; i++)
        await window.api.invoke('todos:create', {
          title: 'Review chapter ' + (i + 1),
          dueDate: today
        })
    },
    { title, today: todayInZone('UTC', new Date().toISOString()) }
  )
  await page.reload()
  await waitForShell(page)
  const normal = await windowState()
  await page.getByRole('button', { name: 'Mini mode' }).click()
  await expect.poll(windowState).toMatchObject(tabSize)
  await launched.app.evaluate(({ BrowserWindow, screen }) => {
    const { x, y } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0].setPosition(x + 16, y + 16)
  })
  const position = await windowState()
  const tab = page.getByRole('button', { name: /Show today.s to-dos/i })
  await tab.focus()
  await page.keyboard.press('Enter')
  await expect.poll(windowState).toEqual({ ...position, width: 320, height: 330 })
  const list = page.getByRole('region', { name: 'Today’s to-dos' })
  await expect(list.getByRole('checkbox')).toHaveCount(11)
  const edit = list.getByRole('button', { name: title })
  await edit.scrollIntoViewIfNeeded()
  await expect(edit).toBeInViewport()
  await settle(page)
  await page.screenshot({ path: resolve(screenshots, 'mini-window-dark.png'), scale: 'css' })
  await edit.click()
  await expect(page.getByRole('dialog', { name: 'Edit to-do' })).toBeVisible()
  await expect.poll(windowState).toEqual(normal)
  expect(launched.pageErrors).toEqual([])
  expect(launched.consoleErrors).toEqual([])
})
