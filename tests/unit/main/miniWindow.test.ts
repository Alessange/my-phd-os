import { EventEmitter } from 'node:events'
import type { DatabaseSync } from 'node:sqlite'
import { screen, type BrowserWindow, type Display, type Rectangle } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setWindowState } from '@main/database/repositories/settings'
import { attachWindowStatePersistence } from '@main/windows/mainWindow'
import { setMiniExpanded, setMiniMode } from '@main/windows/miniWindow'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return { screen: Object.assign(new EventEmitter(), { getDisplayMatching: vi.fn() }) }
})
vi.mock('@main/database/repositories/settings', () => ({ setWindowState: vi.fn() }))
vi.mock('@main/logging/logger', () => ({ logAppError: vi.fn(), logger: { debug: vi.fn() } }))

const desktop = { x: -1920, y: 24, width: 1920, height: 980 }
const initial = { x: -1640, y: 80, width: 1234, height: 789 }
const expected = { x: -232, y: 936, width: 216, height: 52 }
const selectDisplay = (workArea: Rectangle): void => {
  vi.mocked(screen.getDisplayMatching).mockReturnValue({ workArea } as Display)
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
    unmaximize: () => {
      maximized = false
    }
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
    const db = {} as DatabaseSync
    attachWindowStatePersistence(host, db)
    toggle(true)
    setMiniExpanded(host, true)
    host.emit('move')
    host.emit('close')
    host.emit('closed')
    expect(setWindowState).toHaveBeenLastCalledWith(db, { ...initial, isMaximized: true })
    expect(host.webContents.getZoomFactor()).toBe(1.25)
    expect(screen.listenerCount('display-metrics-changed')).toBe(0)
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
