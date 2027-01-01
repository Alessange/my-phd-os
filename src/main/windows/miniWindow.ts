import { screen, type BrowserWindow, type Point, type Rectangle, type Size } from 'electron'
import { AppError } from '@shared/errors'
import type { WindowState } from '../database/repositories/settings'
import { logAppError } from '../logging/logger'

const MINI_SIZE = { width: 216, height: 52 }
const LIST_SIZE = { width: 320, height: 330 }
const MARGIN = 16
type MiniSession = { normal: WindowState; restore: () => void; tabOffset?: Point }
const sessions = new WeakMap<BrowserWindow, MiniSession>()

/** Move, resize, unmaximize and close can all trigger a save during a mini session. */
export const windowStateForPersistence = (window: BrowserWindow): WindowState =>
  sessions.get(window)?.normal ?? {
    ...window.getNormalBounds(),
    isMaximized: window.isMaximized()
  }

const corner = (area: Rectangle, size: Size): Rectangle => ({
  x: area.x + Math.max(0, area.width - size.width - MARGIN),
  y: area.y + Math.max(0, area.height - size.height - MARGIN),
  width: Math.min(area.width, size.width),
  height: Math.min(area.height, size.height)
})

function placeMini(window: BrowserWindow, bounds: Rectangle): void {
  // macOS locks the frame at its current size while resizing is disabled.
  window.setResizable(true)
  try {
    window.setMinimumSize(
      Math.min(MINI_SIZE.width, bounds.width),
      Math.min(MINI_SIZE.height, bounds.height)
    )
    window.setBounds(bounds)
  } finally {
    window.setResizable(false)
    window.setMaximizable(false)
    window.setFullScreenable(false)
    if (process.platform === 'darwin') window.setWindowButtonVisibility(false)
  }
}

/** Keep the tab's position relative to the list, even if the user drags the list. */
export function setMiniExpanded(window: BrowserWindow, expanded: boolean, rows = 4): boolean {
  const active = sessions.get(window)
  if (!active || window.isDestroyed()) return false
  if (Boolean(active.tabOffset) === expanded) return expanded
  const current = window.getBounds()
  const area = screen.getDisplayMatching(current).workArea
  const size = expanded ? LIST_SIZE : MINI_SIZE
  const width = Math.min(size.width, area.width)
  // Budget for the tab, date and at most two lines per task. Longer lists scroll.
  const height = Math.min(size.height, area.height, 106 + Math.max(1, rows) * 60)
  const right = current.x + current.width / 2 > area.x + area.width / 2
  const bottom = current.y + current.height / 2 > area.y + area.height / 2
  const left = current.x + (active.tabOffset?.x ?? (right ? current.width - width : 0))
  const top = current.y + (active.tabOffset?.y ?? (bottom ? current.height - height : 0))
  const x = Math.max(area.x, Math.min(left, area.x + area.width - width))
  const y = Math.max(area.y, Math.min(top, area.y + area.height - height))
  placeMini(window, { x, y, width, height })
  active.tabOffset = expanded ? { x: current.x - x, y: current.y - y } : undefined
  return expanded
}

/** Keep the same renderer, including the open page and any unsaved edits. */
export function setMiniMode(window: BrowserWindow, enabled: boolean): boolean {
  if (window.isDestroyed()) throw new AppError('IO', 'No window is available.')
  const active = sessions.get(window)
  if (!enabled) {
    active?.restore()
    return false
  }
  if (active) return true
  if (window.isFullScreen()) {
    throw new AppError('CONFLICT', 'Exit full screen before switching to mini mode.')
  }

  const contents = window.webContents
  const zoom = contents.getZoomFactor()
  const normal = { ...window.getNormalBounds(), isMaximized: window.isMaximized() }
  const [minWidth, minHeight] = window.getMinimumSize()
  const target = corner(screen.getDisplayMatching(window.getBounds()).workArea, MINI_SIZE)
  const isMac = process.platform === 'darwin'

  const recoverDisplay = (): void => {
    if (window.isDestroyed()) return
    const current = window.getBounds()
    const area = screen.getDisplayMatching(current).workArea
    if (
      current.x < area.x ||
      current.y < area.y ||
      current.x + current.width > area.x + area.width ||
      current.y + current.height > area.y + area.height
    ) {
      const tab = corner(area, MINI_SIZE)
      const next = session.tabOffset
        ? corner(area, { width: LIST_SIZE.width, height: current.height })
        : tab
      placeMini(window, next)
      if (session.tabOffset) session.tabOffset = { x: tab.x - next.x, y: tab.y - next.y }
    }

    // The large window may have been on a different screen from the dragged mini window.
    const home = screen.getDisplayMatching(normal).workArea
    normal.width = Math.min(normal.width, home.width)
    normal.height = Math.min(normal.height, home.height)
    normal.x = Math.max(home.x, Math.min(normal.x, home.x + home.width - normal.width))
    normal.y = Math.max(home.y, Math.min(normal.y, home.y + home.height - normal.height))
  }
  const restoreZoom = (): void => {
    if (!contents.isDestroyed() && contents.getZoomFactor() !== zoom) contents.setZoomFactor(zoom)
  }
  const dispose = (): void => {
    sessions.delete(window)
    screen.off('display-removed', recoverDisplay)
    screen.off('display-metrics-changed', recoverDisplay)
    contents.off('did-navigate', reset)
    contents.off('render-process-gone', reset)
    window.off('close', restoreZoom)
    window.off('closed', dispose)
  }
  const restore = (): void => {
    const { isMaximized, ...bounds } = normal
    window.setResizable(true)
    window.setMinimumSize(minWidth, minHeight)
    window.setBounds(bounds)
    window.setMaximizable(true)
    window.setFullScreenable(true)
    if (isMac) window.setWindowButtonVisibility(true)
    if (isMaximized) window.maximize()
    restoreZoom()
    window.setAlwaysOnTop(false)
    dispose()
  }
  const reset = (): void => {
    try {
      if (!window.isDestroyed()) restore()
    } catch (error) {
      dispose()
      logAppError('window.mini.restore', error)
    }
  }

  const session: MiniSession = { normal, restore }
  sessions.set(window, session)
  window.once('close', restoreZoom)
  window.once('closed', dispose)
  contents.once('did-navigate', reset)
  contents.once('render-process-gone', reset)
  screen.on('display-removed', recoverDisplay)
  screen.on('display-metrics-changed', recoverDisplay)
  try {
    window.setAlwaysOnTop(true, 'floating')
    if (normal.isMaximized) window.unmaximize()
    if (zoom !== 1) contents.setZoomFactor(1)
    placeMini(window, target)
    return true
  } catch (error) {
    reset()
    throw error
  }
}
