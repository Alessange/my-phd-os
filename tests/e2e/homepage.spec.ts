import { expect, test } from '@playwright/test'
import { launchApp, waitForShell } from './helpers/launchApp'

interface HomepageFixture {
  loads: number
  browser: string[]
}

test('the saved homepage opens on demand in an isolated view and closes cleanly', async () => {
  const launched = await launchApp()
  const { app, page } = launched
  const url = 'https://example.github.io/'
  try {
    await app.evaluate(({ session, shell }, homepage) => {
      const state: HomepageFixture = { loads: 0, browser: [] }
      ;(globalThis as unknown as { homepage: HomepageFixture }).homepage = state
      shell.openExternal = async (link) => {
        state.browser.push(link)
      }
      // Handle every HTTPS request in the isolated session locally, including icons.
      session.fromPartition('homepage').protocol.handle('https', (request) => {
        if (request.url !== homepage) return new Response(null, { status: 404 })
        return new Response(
          '<!doctype html><h1>Portfolio ' +
            ++state.loads +
            '</h1><a href="https://example.org/paper">Paper</a>',
          {
            headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }
          }
        )
      })
    }, url)
    const fixture = (): Promise<HomepageFixture> =>
      app.evaluate(() => (globalThis as unknown as { homepage: HomepageFixture }).homepage)
    const views = (): Promise<number[]> =>
      app.evaluate(({ session, webContents }) =>
        webContents
          .getAllWebContents()
          .filter((item) => item.session === session.fromPartition('homepage'))
          .map((item) => item.id)
      )
    const heading = (): Promise<string | null> =>
      app.evaluate(async ({ BrowserWindow, WebContentsView, session }) => {
        const child = BrowserWindow.getAllWindows()[0].contentView.children.find(
          (item) =>
            item instanceof WebContentsView &&
            item.webContents.session === session.fromPartition('homepage')
        )
        if (!(child instanceof WebContentsView) || child.webContents.isLoadingMainFrame())
          return null
        return child.webContents.executeJavaScript(
          "document.querySelector('h1')?.textContent ?? null"
        )
      })

    await waitForShell(page)
    const shortcut = page.getByRole('button', { name: 'My homepage', exact: true })
    const dialog = page.getByRole('dialog', { name: 'My homepage' })
    await shortcut.click()
    const input = page.getByLabel('Homepage URL', { exact: true })
    await input.fill(url)
    expect(await fixture()).toEqual({ loads: 0, browser: [] })
    await page.getByRole('button', { name: 'Save and open' }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Open in browser' })).toBeVisible()
    await expect.poll(heading).toBe('Portfolio 1')
    const ids = await views()
    expect(ids).toHaveLength(1)
    const isolation = await app.evaluate(async ({ webContents }, id) => {
      const contents = webContents.fromId(id)!
      return {
        url: contents.getURL(),
        globals: await contents.executeJavaScript(
          '[typeof window.api, typeof require, typeof process]'
        )
      }
    }, ids[0])
    expect(isolation).toEqual({ url, globals: ['undefined', 'undefined', 'undefined'] })

    await app.evaluate(async ({ webContents }, id) => {
      await webContents.fromId(id)!.executeJavaScript("document.querySelector('a').click()")
    }, ids[0])
    await expect(dialog.getByRole('button', { name: 'Open link in browser' })).toBeVisible()
    expect(await fixture()).toEqual({ loads: 1, browser: [] })
    await dialog.getByRole('button', { name: 'Dismiss' }).click()
    await dialog.getByRole('button', { name: 'Open in browser', exact: true }).click()
    expect(await fixture()).toEqual({ loads: 1, browser: [url] })
    await dialog.getByRole('button', { name: 'Refresh homepage' }).click()
    await expect.poll(heading).toBe('Portfolio 2')
    await dialog.getByRole('button', { name: 'Close homepage' }).click()
    await expect(dialog).toBeHidden()
    await expect.poll(views).toEqual([])

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 640))
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    await shortcut.click()
    await expect(dialog).toBeVisible()
    await expect(input).toBeHidden()
    await expect.poll(heading).toBe('Portfolio 3')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect.poll(views).toEqual([])
    expect(await fixture()).toEqual({ loads: 3, browser: [url] })
    expect(launched.pageErrors).toEqual([])
    expect(launched.consoleErrors).toEqual([])
  } finally {
    await launched.close()
  }
})
