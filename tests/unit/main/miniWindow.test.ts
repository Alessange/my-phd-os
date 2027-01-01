import { EventEmitter } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { screen, type BrowserWindow, type Display, type Rectangle } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getWindowState, writeJsonSetting } from '@main/database/repositories/settings'
import { attachWindowStatePersistence } from '@main/windows/mainWindow'
import {
  initializeMiniPosition,
  miniViewport,
  setMiniExpanded,
  setMiniMode,
  windowStateForPersistence
} from '@main/windows/miniWindow'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    screen: Object.assign(new EventEmitter(), {
      getDisplayMatching: vi.fn(),
      getAllDisplays: vi.fn()
    })
  }
})
vi.mock('@main/logging/logger', () => ({ logAppError: vi.fn(), logger: { debug: vi.fn() } }))

const desktop = { x: -1920, y: 24, width: 1920, height: 980 }
const initial = { x: -1640, y: 80, width: 1234, height: 789 }
const expected = { x: -232, y: 936, width: 216, height: 52 }
const selectDisplay = (workArea: Rectangle, id = 7): void => {
  const display = { id, workArea } as Display
  vi.mocked(screen.getDisplayMatching).mockReturnValue(display)
  vi.mocked(screen.getAllDisplays).mockReturnValue([display])
}

const testDb = (): DatabaseSync => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT)')
  return db
}

function fixture(maximized = false): { host: BrowserWindow; toggle: (mini: boolean) => boolean } {
  let bounds = initial
  let zoom = 1.25
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getZoomFactor: () => zoom,
    setZoomFactor: (value: number) => {
      zoom = value
    }
  })
  const host = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    isMinimized: () => false,
    isFullScreen: vi.fn(() => false),
    isMaximized: () => maximized,
    getNormalBounds: () => bounds,
    getBounds: () => (maximized ? desktop : bounds),
    getMinimumSize: () => [960, 640],
    setMinimumSize: vi.fn(),
    setBounds: vi.fn((rect: Rectangle) => {
      bounds = rect
    }),
    setResizable: vi.fn(),
    setMaximizable: vi.fn(),
    setFullScreenable: vi.fn(),
    setWindowButtonVisibility: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    maximize: () => {
      maximized = true
    },
    unmaximize: vi.fn(() => {
      maximized = false
    })
  })
  const window = host as unknown as BrowserWindow
  return { host: window, toggle: (mini) => setMiniMode(window, mini) }
}

describe('mini window', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectDisplay(desktop)
  })

  it.each([false, true])(
    'shrinks once and restores original bounds, zoom and maximized=%s',
    (maximized) => {
      const { host, toggle } = fixture(maximized)
      expect(toggle(true)).toBe(true)
      expect(toggle(true)).toBe(true)
      expect(host.getBounds()).toEqual(expected)
      expect(host.webContents.getZoomFactor()).toBe(1)
      expect(host.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
      expect(host.setMaximizable).toHaveBeenCalledWith(false)
      if (process.platform === 'darwin')
        expect(host.setWindowButtonVisibility).toHaveBeenCalledWith(false)
      host.setBounds({ ...expected, x: -1000 })
      expect(toggle(false)).toBe(false)
      expect(toggle(false)).toBe(false)
      expect(host.isMaximized()).toBe(maximized)
      expect(host.getNormalBounds()).toEqual(initial)
      expect(host.webContents.getZoomFactor()).toBe(1.25)
      expect(host.setMinimumSize).toHaveBeenLastCalledWith(960, 640)
      expect(host.setAlwaysOnTop).toHaveBeenLastCalledWith(false)
      expect(host.setResizable).toHaveBeenLastCalledWith(true)
      expect(screen.listenerCount('display-removed')).toBe(0)
    }
  )

  it.each([
    [expected, { x: -336, y: 658 }],
    [
      { ...expected, x: -1900, y: 50 },
      { x: -1900, y: 50 }
    ],
    [
      { ...expected, x: -1900 },
      { x: -1900, y: 658 }
    ],
    [
      { ...expected, y: 50 },
      { x: -336, y: 50 }
    ],
    [
      { ...expected, x: -1069, y: 487 },
      { x: -1069, y: 487 }
    ]
  ])('expands inward from the nearest edges and returns to %o', (tab, position) => {
    const { host, toggle } = fixture()
    expect(setMiniExpanded(host, true)).toBe(false)
    toggle(true)
    host.setBounds(tab)
    expect(setMiniExpanded(host, true)).toBe(true)
    expect(setMiniExpanded(host, true)).toBe(true)
    expect(host.getBounds()).toEqual({ ...position, width: 320, height: 330 })
    expect(host.setResizable).toHaveBeenLastCalledWith(false)
    expect(setMiniExpanded(host, false)).toBe(false)
    expect(host.getBounds()).toEqual(tab)
    setMiniExpanded(host, true)
    toggle(false)
    expect(host.getBounds()).toEqual(initial)
    expect(setMiniExpanded(host, true)).toBe(false)
  })

  it('follows a dragged list and clamps the tab to the display', () => {
    const { host, toggle } = fixture()
    toggle(true)
    setMiniExpanded(host, true)
    host.setBounds({ x: -300, y: 680, width: 320, height: 330 })
    setMiniExpanded(host, false)
    expect(host.getBounds()).toEqual({ ...expected, x: -216, y: 952 })
    toggle(false)
  })

  it('persists the large window when closed while floating', () => {
    const { host, toggle } = fixture(true)
    const db = testDb()
    attachWindowStatePersistence(host, db)
    toggle(true)
    setMiniExpanded(host, true)
    host.emit('move')
    host.emit('close')
    host.emit('closed')
    expect(getWindowState(db)).toEqual({
      ...initial,
      isMaximized: true,
      miniPosition: { displayId: 7, right: true, bottom: true, dx: 16, dy: 16 }
    })
    db.close()
    expect(host.webContents.getZoomFactor()).toBe(1.25)
    expect(screen.listenerCount('display-metrics-changed')).toBe(0)
  })

  it('can start hidden in mini mode and defer maximization until restoring', () => {
    const { host } = fixture()
    expect(miniViewport(null)).toBeUndefined()
    expect(miniViewport(host)).toBeUndefined()
    setMiniMode(host, true, true)
    expect(host.unmaximize).not.toHaveBeenCalled()
    expect(miniViewport(host)).toEqual({ width: initial.width, height: initial.height })
    expect(windowStateForPersistence(host).isMaximized).toBe(true)
    setMiniMode(host, false)
    expect(host.isMaximized()).toBe(true)
    expect(miniViewport(host)).toBeUndefined()
  })

  it.each([true, false])(
    'remembers the tab through restore, immediate close and restart, expanded=%s',
    (expanded) => {
      const db = testDb()
      const { host, toggle } = fixture()
      attachWindowStatePersistence(host, db)
      toggle(true)
      setMiniExpanded(host, expanded, 1)
      const bounds = host.getBounds()
      host.setBounds({ ...bounds, x: bounds.x - 60, y: bounds.y - 45 })
      // No move event or debounce delay before exiting mini mode.
      toggle(false)
      expect(host.getBounds()).toEqual(initial)
      host.emit('close')
      host.emit('closed')
      const saved = getWindowState(db)
      db.close()
      expect(saved).toEqual({
        ...initial,
        isMaximized: false,
        miniPosition: { displayId: 7, right: true, bottom: true, dx: 76, dy: 61 }
      })
      const reopened = fixture()
      initializeMiniPosition(reopened.host, saved)
      expect(windowStateForPersistence(reopened.host)).toEqual(saved)
      reopened.toggle(true)
      expect(reopened.host.getBounds()).toEqual({ ...expected, x: -292, y: 891 })
      reopened.toggle(false)
    }
  )

  it('remembers the dragged position on the same screen and adapts to new work areas', () => {
    const { host, toggle } = fixture()
    toggle(true)
    host.setBounds({ ...expected, x: -1890, y: 70 })
    toggle(false)
    toggle(true)
    expect(host.getBounds()).toEqual({ ...expected, x: -1890, y: 70 })
    selectDisplay({ x: 0, y: -1100, width: 1480, height: 900 })
    screen.emit('display-metrics-changed')
    expect(host.getBounds()).toEqual({ ...expected, x: 30, y: -1054 })
    setMiniExpanded(host, true, 1)
    selectDisplay({ x: 40, y: 22, width: 1400, height: 840 }, 8)
    screen.emit('display-removed')
    expect(host.getBounds()).toEqual({ width: 320, height: 166, x: 70, y: 68 })
    setMiniExpanded(host, false)
    expect(host.getBounds()).toEqual({ ...expected, x: 70, y: 68 })
    toggle(false)
  })

  it('ignores a corrupt position without dropping the normal frame', () => {
    const db = testDb()
    const normal = { ...initial, isMaximized: false }
    writeJsonSetting(db, 'window', {
      ...normal,
      miniPosition: { displayId: 7, right: false, bottom: true, dx: -50, dy: 'bad' }
    })
    const saved = getWindowState(db)
    db.close()
    expect(saved).toEqual(normal)
    const { host, toggle } = fixture()
    initializeMiniPosition(host, saved)
    toggle(true)
    expect(host.getBounds()).toEqual(expected)
    toggle(false)
  })

  it('chooses the saved display independently of the normal window', () => {
    const screenA = { id: 7, workArea: desktop } as Display
    const screenB = { id: 8, workArea: { x: 10, y: -400, width: 1280, height: 800 } } as Display
    vi.mocked(screen.getAllDisplays).mockReturnValue([screenA, screenB])
    vi.mocked(screen.getDisplayMatching).mockImplementation(({ x }) => (x < 0 ? screenA : screenB))
    const { host, toggle } = fixture()
    initializeMiniPosition(host, {
      ...initial,
      isMaximized: false,
      miniPosition: { displayId: 8, right: false, bottom: true, dx: 10, dy: 44 }
    })
    toggle(true)
    expect(host.getBounds()).toEqual({ ...expected, x: 20, y: 304 })
    toggle(false)
    expect(host.getBounds()).toEqual(initial)
  })

  it.each(['did-navigate', 'render-process-gone'])('restores on %s', (event) => {
    const { host, toggle } = fixture()
    toggle(true)
    host.webContents.emit(event)
    expect(host.getBounds()).toEqual(initial)
    expect(host.setAlwaysOnTop).toHaveBeenLastCalledWith(false)
  })

  it.each([false, true])(
    'recovers both sizes after monitor disconnect, expanded=%s',
    (expanded) => {
      const { host, toggle } = fixture()
      toggle(true)
      setMiniExpanded(host, expanded)
      selectDisplay({ x: 0, y: 24, width: 1200, height: 740 })
      screen.emit('display-removed')
      if (expanded) {
        expect(host.getBounds()).toEqual({ x: 864, y: 418, width: 320, height: 330 })
        setMiniExpanded(host, false)
      }
      expect(host.getBounds()).toEqual({ x: 968, y: 696, width: 216, height: 52 })
      toggle(false)
      expect(host.getBounds()).toEqual({ x: 0, y: 24, width: 1200, height: 740 })
    }
  )

  it('rejects full screen and rolls back a failed native transition', () => {
    const { host, toggle } = fixture()
    vi.mocked(host.isFullScreen).mockReturnValueOnce(true)
    expect(() => toggle(true)).toThrow('Exit full screen')
    expect(host.setBounds).not.toHaveBeenCalled()
    vi.mocked(host.setFullScreenable).mockImplementationOnce(() => {
      throw new Error('Failed to float')
    })
    expect(() => toggle(true)).toThrow('Failed to float')
    expect(host.getBounds()).toEqual(initial)
    expect(host.setAlwaysOnTop).toHaveBeenLastCalledWith(false)
    expect(host.webContents.getZoomFactor()).toBe(1.25)
    expect(screen.listenerCount('display-removed')).toBe(0)
  })
})
