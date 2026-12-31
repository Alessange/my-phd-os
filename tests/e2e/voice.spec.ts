import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { addDays, todayInZone } from '../../src/shared/dates'
import type { MoneyEntry } from '../../src/shared/types/activity'
import type { ReminderLink } from '../../src/shared/ipc/channels/reminders'
import { launchApp, settle, waitForShell, type LaunchedApp } from './helpers/launchApp'

test.skip(process.platform !== 'darwin', 'On-device voice commands require macOS')

interface VoiceState {
  nextTranscript: string
  locales: string[]
  unexpected: string[]
  lists: number
  alerts: ReminderLink[]
}

let launched: LaunchedApp
test.beforeEach(async () => {
  launched = await launchApp()
  // Keep the real parser and commit path on the temporary DB. Replace every microphone,
  // credential, network and Apple Events entry point before interacting with the shell.
  await launched.app.evaluate(({ ipcMain }) => {
    for (const name of ['listen', 'stop', 'cancel', 'status', 'key', 'interpret'])
      ipcMain.removeHandler('voice:' + name)
    for (const name of ['links', 'lists', 'save', 'cancel', 'test'])
      ipcMain.removeHandler('reminders:' + name)
    const host = globalThis as unknown as { voice: VoiceState }
    const state: VoiceState = {
      nextTranscript: '',
      locales: [],
      unexpected: [],
      lists: 0,
      alerts: []
    }
    host.voice = state
    let complete: ((value: string) => void) | undefined
    ipcMain.handle('voice:listen', (event, { locale }: { locale: string }) => {
      state.locales.push(locale)
      return new Promise<string>((resolveTranscript) => {
        complete = resolveTranscript
        event.sender.send('voice:listening', { ready: true })
      })
    })
    ipcMain.handle('voice:stop', () => {
      complete?.(state.nextTranscript)
      complete = undefined
      return { ok: true }
    })
    ipcMain.handle('voice:cancel', () => {
      complete?.('')
      complete = undefined
      return { ok: true }
    })
    ipcMain.handle('voice:status', () => ({ connected: false, budget: 30, estimate: 0 }))
    for (const name of ['voice:key', 'voice:interpret', 'reminders:test', 'reminders:cancel']) {
      ipcMain.handle(name, () => {
        state.unexpected.push(name)
        throw new Error('Unexpected IPC: ' + name)
      })
    }
    ipcMain.handle('reminders:links', () => state.alerts)
    ipcMain.handle('reminders:lists', () => {
      state.lists++
      return [{ id: 'home', name: 'Home', account: 'iCloud', isDefault: true }]
    })
    ipcMain.handle('reminders:save', (_, request: ReminderLink) => {
      state.alerts.push(request)
      return request
    })
  })
  const { page } = launched
  await waitForShell(page)
  await page.evaluate(() =>
    window.api.invoke('settings:update', { timezone: 'UTC', theme: 'light', dateFormat: 'iso' })
  )
  await page.reload()
  await waitForShell(page)
})

const state = (): Promise<VoiceState> =>
  launched.app.evaluate(() => (globalThis as unknown as { voice: VoiceState }).voice)

test.afterEach(async () => {
  try {
    expect((await state()).unexpected).toEqual([])
    expect(launched.pageErrors).toEqual([])
    expect(launched.consoleErrors).toEqual([])
  } finally {
    await launched?.close()
  }
})

async function speak(
  transcript: string,
  entry: 'shortcut' | 'button' = 'shortcut'
): Promise<Locator> {
  await launched.app.evaluate((_, next: string) => {
    const host = globalThis as unknown as { voice: VoiceState }
    host.voice.nextTranscript = next
  }, transcript)
  const { page } = launched
  if (entry === 'shortcut') await page.keyboard.press('Meta+j')
  else await page.getByRole('button', { name: /^Voice command/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice command', exact: true })
  const finish = dialog.getByRole('button', { name: 'Finish', exact: true })
  await expect(finish).toBeEnabled()
  await finish.click()
  await expect(dialog.getByLabel('Transcript')).toHaveValue(transcript)
  return dialog
}

test('Mandarin expenses stay a preview until saved, then appear in the local summary', async () => {
  const { page } = launched
  const money = (): Promise<MoneyEntry[]> => page.evaluate(() => window.api.invoke('money:list'))
  const order = '午饭三十八块，咖啡二十五元。'
  const preview = await speak(order)
  await expect(preview.getByText('午饭', { exact: true })).toBeVisible()
  await expect(preview.getByText(/¥38\.00/)).toBeVisible()
  await expect(preview.getByText(/¥25\.00/)).toBeVisible()
  expect(await money()).toEqual([])
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(preview).toBeHidden()
  expect(await money()).toEqual([])
  const retry = await speak(order, 'button')
  await settle(page)
  const folder = resolve('tests/e2e/__screenshots__')
  mkdirSync(folder, { recursive: true })
  await page.screenshot({ path: resolve(folder, 'voice-preview.png'), scale: 'css' })
  await retry.getByRole('button', { name: 'Save 2 items', exact: true }).click()
  await expect(retry).toBeHidden()
  const saved = await money()
  expect(saved).toHaveLength(2)
  expect(saved).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'expense',
        currency: 'CNY',
        amountCents: 3800,
        note: '午饭'
      }),
      expect.objectContaining({ kind: 'expense', currency: 'CNY', amountCents: 2500, note: '咖啡' })
    ])
  )
  const report = await speak('今天花了多少钱？')
  await expect(report.getByText('¥63.00', { exact: true })).toBeVisible()
  await report.getByRole('button', { name: 'Open Money' }).click()
  await expect(page.locator('main h1')).toHaveText('Money')
  expect(await money()).toEqual(saved)
  expect(await state()).toMatchObject({
    locales: ['zh-CN', 'zh-CN', 'zh-CN'],
    lists: 0,
    alerts: []
  })
})

test('English capture creates a to-do selectable from the spoken daily brief', async () => {
  const { page } = launched
  await page.keyboard.press('Meta+5')
  await page.getByRole('button', { name: 'Voice settings' }).click()
  const options = page.getByRole('dialog', { name: 'Voice settings' })
  await options.getByRole('radio', { name: 'English' }).click()
  await options.getByRole('button', { name: 'Done' }).click()
  await expect(options).toBeHidden()
  const capture = await speak('Add a task to revise the abstract today.')
  await expect(capture.getByText('revise the abstract', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.api.invoke('todos:list'))).toEqual([])
  await capture.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(capture).toBeHidden()
  const brief = await speak('What should I do today?')
  await expect(brief.getByRole('button', { name: /revise the abstract/ })).toBeVisible()
  await brief.getByRole('button', { name: 'Open day' }).click()
  await expect(page.locator('main h1')).toHaveText('To-dos')
  await expect(page.getByRole('checkbox', { name: 'revise the abstract' })).toBeVisible()
  expect(await state()).toMatchObject({ locales: ['en-US', 'en-US'], lists: 0, alerts: [] })
})

test('spoken reminder prefills the local time and waits for separate Apple confirmation', async () => {
  const { page } = launched
  const today = todayInZone('UTC', new Date().toISOString())
  const voice = await speak('明天下午三点半提醒我交报告。')
  await expect(voice.getByText('交报告', { exact: true })).toBeVisible()
  expect(await state()).toMatchObject({ lists: 0, alerts: [] })
  expect(await page.evaluate(() => window.api.invoke('todos:list'))).toEqual([])
  await voice.getByRole('button', { name: 'Save to-do & set alert' }).click()
  const dialog = page.getByRole('dialog', { name: 'Apple Reminders' })
  const tomorrow = addDays(today, 1)
  await expect(dialog.getByLabel(/Remind me/)).toHaveValue(tomorrow + 'T15:30')
  const [todo] = await page.evaluate(() => window.api.invoke('todos:list'))
  expect(todo).toMatchObject({ title: '交报告', dueDate: tomorrow })
  const confirm = dialog.getByRole('button', { name: 'Set reminder', exact: true })
  await expect(confirm).toBeEnabled()
  expect(await state()).toMatchObject({ lists: 1, alerts: [] })
  await confirm.click()
  await expect(dialog).toBeHidden()
  expect((await state()).alerts).toEqual([
    { kind: 'todo', id: todo.id, listId: 'home', at: tomorrow + 'T15:30:00.000Z' }
  ])
})
