import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, expect, type Locator } from '@playwright/test'
import { launchApp, settle, waitForShell } from './helpers/launchApp'

test('three calendars, one shared invite and a real overlap', async () => {
  const launched = await launchApp()
  const { app, page } = launched
  const screenshots = resolve('tests/e2e/__screenshots__')
  mkdirSync(screenshots, { recursive: true })
  try {
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setSize(1380, 860)
      for (const name of ['accounts', 'connect', 'connection', 'external'])
        ipcMain.removeHandler('calendar:' + name)
      let mode = 'off'
      ipcMain.handle('calendar:connection', () => ({ mode, ids: [] }))
      ipcMain.handle('calendar:accounts', () =>
        ['Studio', 'Lab', 'Home'].map((title) => ({ id: title, title, account: 'Exchange' }))
      )
      ipcMain.handle('calendar:connect', (_, options) => {
        mode = options.mode
        return options
      })
      ipcMain.handle('calendar:external', () => {
        const event = (
          id: string,
          title: string,
          day: number,
          from: string,
          until: string,
          sourceLabel: string,
          uid = id,
          pending = false
        ): object => {
          const date = '2028-04-' + day
          const stamp = (time: string): string => date + 'T' + time + ':00.000Z'
          return {
            id: 'apple:' + id,
            title,
            startAt: stamp(from),
            endAt: stamp(until),
            timezone: 'UTC',
            allDay: false,
            sourceManaged: true,
            category: 'meeting',
            createdAt: stamp('07:00'),
            updatedAt: stamp('07:00'),
            sourceLabel,
            meetingKey: uid,
            appleInvite: pending ? 'pending' : 'synced'
          }
        }
        return mode === 'off'
          ? []
          : [
              event('1', 'Research seminar', 10, '09:30', '11:00', 'Campus'),
              event('2', 'Design critique', 11, '12:00', '13:00', 'Studio'),
              event('3', 'Lab meeting', 12, '10:00', '11:30', 'Campus'),
              event('4', 'Roadmap review', 12, '11:00', '12:00', 'Work', '4', true),
              event('5', 'Project kickoff', 13, '09:00', '10:00', 'Studio', 'shared'),
              event('6', 'Project kickoff', 13, '09:00', '10:00', 'Campus', 'shared'),
              event('7', 'Demo rehearsal', 10, '14:00', '15:30', 'Work'),
              event('8', 'Office hours', 11, '09:30', '10:30', 'Campus'),
              event('9', 'Intern onboarding', 14, '13:00', '14:30', 'Studio'),
              event('10', 'Reading group', 13, '14:00', '15:30', 'Campus')
            ]
      })
    })
    await waitForShell(page)
    await page.evaluate(() =>
      window.api.invoke('settings:update', {
        timezone: 'UTC',
        theme: 'light',
        clock: '24h',
        dateFormat: 'iso',
        defaultCalendarView: 'timeGridWeek'
      })
    )
    await page.reload()
    await waitForShell(page)
    await page.keyboard.press('Meta+5')
    const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
    await button('Connect Apple Calendar').click()
    await page.getByRole('radio', { name: 'All calendars' }).click()
    await button('Connect').click()
    await expect(button('Disconnect')).toBeVisible()
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send('app:navigate', {
        page: 'calendar',
        params: { date: '2028-04-12' }
      })
    )
    await expect(button('1 conflict')).toBeVisible()
    await expect(page.locator('.fc-event').filter({ hasText: 'Project kickoff' })).toHaveCount(1)
    await expect(page.locator('.calendar-overlap')).toHaveCount(2)
    await settle(page)
    await page.screenshot({ path: resolve(screenshots, 'unified-week.png'), scale: 'css' })
    const lab = page.locator('.fc-timegrid-event').filter({ hasText: 'Lab meeting' })
    await lab.hover()
    const preview = page.getByRole('tooltip')
    await expect(preview).toContainText('Lab meeting')
    await expect(preview).toContainText('10:00 – 11:30')
    await expect(preview).toContainText('Schedule conflict')
    await settle(page)
    await expect(preview).toBeVisible()
    await page.screenshot({ path: resolve(screenshots, 'meeting-preview.png'), scale: 'device' })
    await expect(preview).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(preview).toHaveCount(0)
    await page.mouse.move(2, 2)
    await lab.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(lab).toBeFocused()
    await expect(preview).toContainText('Lab meeting')
    await page.keyboard.press('Escape')
    await expect(preview).toHaveCount(0)
    await page.locator('th[data-date="2028-04-12"] [data-navlink]').click()
    await expect(page.getByRole('radio', { name: 'Day', exact: true })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(page.locator('.fc-timeGridDay-view')).toBeVisible()
    await expect(page.locator('.fc-timegrid-event')).toHaveCount(2)
    await button('Add event').click()
    const form = page.getByRole('dialog', { name: 'Create event' })
    await expect(form.getByLabel('Start date')).toHaveValue('2028-04-12')
    await form.getByLabel('Title').fill('Prepare notes')
    await page.keyboard.press('Meta+n')
    await page.keyboard.press('Meta+6')
    await expect(form.getByLabel('Title')).toHaveValue('Prepare notes')
    await form.getByLabel('End time').fill('11:45')
    await form.getByLabel('Start time').fill('10:45')
    await expect(form.getByRole('status')).toContainText('Lab meeting')
    await expect(form.getByRole('status')).toContainText('Roadmap review')
    await settle(page)
    await expect(button('Create event')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: resolve(screenshots, 'find-time.png'), scale: 'css' })
    await form.getByRole('button', { name: /Use next opening · 12:00 – 13:00/ }).click()
    await expect(form.getByLabel('Start time')).toHaveValue('12:00')
    await expect(form.getByLabel('End time')).toHaveValue('13:00')
    await expect(form.getByRole('status')).toHaveCount(0)
    await button('Cancel').click()
    await page.getByRole('radio', { name: 'Week', exact: true }).click()
    await button('1 conflict').click()
    const dialog = page.getByRole('dialog', { name: 'Schedule conflicts' })
    await expect(dialog.getByText(/30 min overlap/)).toBeVisible()
    await settle(page)
    await page.screenshot({ path: resolve(screenshots, 'compare.png'), scale: 'css' })
    await dialog.getByRole('button', { name: /Roadmap review/ }).click()
    await expect(page.getByText(/Invitation awaiting your reply/)).toBeVisible()
    await expect(button('Delete')).toHaveCount(0)
    await expect(button('Edit')).toHaveCount(0)
    await button('Done').click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 640))
    await page.evaluate(() => window.api.invoke('settings:update', { theme: 'dark' }))
    await expect(page.locator('html')).toHaveClass(/dark/)
    await settle(page)
    await expect(page.getByTestId('calendar-board')).toBeInViewport({ ratio: 0.99 })
    await page.screenshot({ path: resolve(screenshots, 'compact-week.png'), scale: 'css' })
    await button('Campus').click()
    await button('Next').click()
    await expect(button('Campus')).toHaveAttribute('aria-pressed', 'true')
    await button('Previous').click()
    await expect(page.locator('.fc-event').filter({ hasText: 'Lab meeting' })).toHaveCount(1)
    await expect(page.locator('.fc-event').filter({ hasText: 'Roadmap review' })).toHaveCount(0)
    await expect(button('1 conflict')).toBeVisible()
    await button('All').click()
    for (const timezone of ['Asia/Shanghai', 'AoE']) {
      await page.evaluate(
        (timezone) => window.api.invoke('settings:update', { timezone }),
        timezone
      )
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.send('app:navigate', {
          page: 'calendar',
          params: { date: '2028-04-12', view: 'timeGridDay' }
        })
      )
      await expect(page.locator('.fc-timeGridDay-view')).toBeVisible()
      await expect(page.getByTestId('calendar-title')).toContainText('April 12, 2028')
      await button('Next').click()
      await expect(page.getByTestId('calendar-title')).toContainText('April 13, 2028')
      await button('Previous').click()
      await expect(page.getByTestId('calendar-title')).toContainText('April 12, 2028')
      await button('Add event').click()
      await expect(form.getByLabel('Start date')).toHaveValue('2028-04-12')
      await expect(button('Create event')).toBeInViewport({ ratio: 1 })
      await button('Cancel').click()
    }
    await page.keyboard.press('Meta+5')
    await button('Disconnect').click()
    await expect(button('Connect Apple Calendar')).toBeVisible()
    await page.keyboard.press('Meta+1')
    await expect(page.getByText('Your calendar is empty.')).toBeVisible()
    expect(await page.evaluate(() => window.api.invoke('calendar:listEvents'))).toEqual([])
    expect(launched.pageErrors).toEqual([])
  } finally {
    await launched.close()
  }
})
