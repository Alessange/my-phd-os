import { screen, type BrowserWindow, type Point, type Rectangle, type Size } from 'electron'
import { AppError } from '@shared/errors'
import type { MiniPosition, WindowState } from '../database/repositories/settings'
import { logAppError } from '../logging/logger'

const MINI_SIZE = { width: 216, height: 52 }
const LIST_SIZE = { width: 320, height: 330 }
const MARGIN = 16
type MiniSession = {
  normal: WindowState
  restore: () => void
  tabOffset?: Point
  tracking: boolean
}
const sessions = new WeakMap<BrowserWindow, MiniSession>()
const positions = new WeakMap<BrowserWindow, MiniPosition>()

export function initializeMiniPosition(
  window: BrowserWindow,
  saved: WindowState | undefined
): void {
  if (saved?.miniPosition) positions.set(window, saved.miniPosition)
  else positions.delete(window)
}

export function miniViewport(window: BrowserWindow | null): Size | undefined {
  const normal = window && sessions.get(window)?.normal
  return normal ? { width: normal.width, height: normal.height } : undefined
}

function rememberTab(window: BrowserWindow): void {
  const active = sessions.get(window)
  if (!active?.tracking || window.isDestroyed()) return
  const bounds = window.getBounds()
  const x = bounds.x + (active.tabOffset?.x ?? 0)
  const y = bounds.y + (active.tabOffset?.y ?? 0)
  const { id, workArea: area } = screen.getDisplayMatching({ x, y, ...MINI_SIZE })
  const left = x - area.x
  const top = y - area.y
  const right = area.width - MINI_SIZE.width - left
  const bottom = area.height - MINI_SIZE.height - top
  positions.set(window, {
    displayId: id,
    right: right < left,
    bottom: bottom < top,
    dx: Math.max(0, Math.min(left, right)),
    dy: Math.max(0, Math.min(top, bottom))
  })
}

/** Move, resize, unmaximize and close can all trigger a save during a mini session. */
export function windowStateForPersistence(window: BrowserWindow): WindowState {
  rememberTab(window)
  const miniPosition = positions.get(window)
  const normal = sessions.get(window)?.normal ?? {
    ...window.getNormalBounds(),
    isMaximized: window.isMaximized()
  }
  return miniPosition ? { ...normal, miniPosition } : normal
}

function savedTab(window: BrowserWindow): { tab: Rectangle; area: Rectangle } {
  const saved = positions.get(window)
  const display = saved && screen.getAllDisplays().find(({ id }) => id === saved.displayId)
  const area = (display ?? screen.getDisplayMatching(window.getBounds())).workArea
  const width = Math.min(MINI_SIZE.width, area.width)
  const height = Math.min(MINI_SIZE.height, area.height)
  const dx = Math.min(saved?.dx ?? MARGIN, Math.floor((area.width - width) / 2))
  const dy = Math.min(saved?.dy ?? MARGIN, Math.floor((area.height - height) / 2))
  const x = area.x + (saved?.right === false ? dx : area.width - width - dx)
  const y = area.y + (saved?.bottom === false ? dy : area.height - height - dy)
  return { tab: { x, y, width, height }, area }
}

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

function anchoredBounds(
  current: Rectangle,
  area: Rectangle,
  size: Size,
  offset?: Point
): Rectangle {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  const right = current.x + current.width / 2 > area.x + area.width / 2
  const bottom = current.y + current.height / 2 > area.y + area.height / 2
  const left = current.x + (offset?.x ?? (right ? current.width - width : 0))
  const top = current.y + (offset?.y ?? (bottom ? current.height - height : 0))
  const x = Math.max(area.x, Math.min(left, area.x + area.width - width))
  const y = Math.max(area.y, Math.min(top, area.y + area.height - height))
  return { x, y, width, height }
}

/** Keep the tab's position relative to the list, even if the user drags the list. */
export function setMiniExpanded(window: BrowserWindow, expanded: boolean, rows = 4): boolean {
  const active = sessions.get(window)
  if (!active || window.isDestroyed()) return false
  if (Boolean(active.tabOffset) === expanded) return expanded
  const current = window.getBounds()
  const area = screen.getDisplayMatching(current).workArea
  // Budget for the tab, date and at most two lines per task. Longer lists scroll.
  const height = Math.min(LIST_SIZE.height, 106 + Math.max(1, rows) * 60)
  const size = expanded ? { width: LIST_SIZE.width, height } : MINI_SIZE
  const next = anchoredBounds(current, area, size, active.tabOffset)
  placeMini(window, next)
  active.tabOffset = expanded ? { x: current.x - next.x, y: current.y - next.y } : undefined
  rememberTab(window)
  return expanded
}

/** Keep the same renderer, including the open page and any unsaved edits. */
export function setMiniMode(
  window: BrowserWindow,
  enabled: boolean,
  restoreMaximized?: boolean
): boolean {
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
  const normal = {
    ...window.getNormalBounds(),
    isMaximized: restoreMaximized ?? window.isMaximized()
  }
  const [minWidth, minHeight] = window.getMinimumSize()
  const { tab: target } = savedTab(window)
  const isMac = process.platform === 'darwin'
  const onMove = (): void => rememberTab(window)

  const recoverDisplay = (): void => {
    if (window.isDestroyed()) return
    const current = window.getBounds()
    const { tab, area } = savedTab(window)
    const next = session.tabOffset
      ? anchoredBounds(tab, area, { width: LIST_SIZE.width, height: current.height })
      : tab
    if (
      next.x !== current.x ||
      next.y !== current.y ||
      next.width !== current.width ||
      next.height !== current.height
    ) {
      placeMini(window, next)
    }
    if (session.tabOffset) session.tabOffset = { x: tab.x - next.x, y: tab.y - next.y }
    rememberTab(window)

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
    window.off('move', onMove)
    window.off('close', restoreZoom)
    window.off('closed', dispose)
  }
  const restore = (): void => {
    rememberTab(window)
    session.tracking = false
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

  const session: MiniSession = { normal, restore, tracking: false }
  sessions.set(window, session)
  window.on('move', onMove)
  window.once('close', restoreZoom)
  window.once('closed', dispose)
  contents.once('did-navigate', reset)
  contents.once('render-process-gone', reset)
  screen.on('display-removed', recoverDisplay)
  screen.on('display-metrics-changed', recoverDisplay)
  try {
    window.setAlwaysOnTop(true, 'floating')
    if (window.isMaximized()) window.unmaximize()
    if (zoom !== 1) contents.setZoomFactor(1)
    placeMini(window, target)
    session.tracking = true
    rememberTab(window)
    return true
  } catch (error) {
    reset()
    throw error
  }
}
