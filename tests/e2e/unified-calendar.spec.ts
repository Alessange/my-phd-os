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
    await button('Campus').click()
    await expect(page.locator('.fc-event').filter({ hasText: 'Roadmap review' })).toHaveCount(0)
    await expect(button('1 conflict')).toBeVisible()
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
