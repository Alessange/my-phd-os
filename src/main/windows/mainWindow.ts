import type { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { BrowserWindow, nativeTheme, screen, type Rectangle } from 'electron'
import type { AppSettings, ThemeId } from '@shared/types/settings'
import {
  getSettings,
  getWindowState,
  setWindowState,
  type WindowState
} from '../database/repositories/settings'
import { logAppError, logger } from '../logging/logger'
import { initializeMiniPosition, setMiniMode, windowStateForPersistence } from './miniWindow'

export const DEFAULT_WINDOW_SIZE = { width: 1440, height: 900 } as const
export const MIN_WINDOW_SIZE = { width: 960, height: 640 } as const
const PERSIST_DEBOUNCE_MS = 300
/** A restored window must overlap a display by at least this much on both axes. */
const MIN_VISIBLE_PX = 64

/**
 * Window ground colours, painted before the first frame. They MUST equal `--paper` (= `--background`)
 * of globals.css in each theme: `oklch(0.985 0.004 85)` and `oklch(0.165 0.004 85)`.
 * `src/renderer/src/styles/tokens.test.ts` computes the hex from the CSS and fails on drift.
 */
export const WINDOW_BACKGROUND = { light: '#fbfaf7', dark: '#0f0e0c' } as const

export interface MainWindowOptions {
  db: DatabaseSync | null
  /** Vite dev-server URL; when absent the bundled `out/renderer/index.html` is loaded. */
  rendererUrl?: string
  rendererIndex: string
  /** Adds `?dbError=1` so the renderer shows the blocking database error screen. */
  dbError: boolean
  /** Development build: DevTools may be opened (menu / shortcut). Off in production. */
  dev: boolean
  icon?: string
}

/** Resolves the stored theme setting to the colour painted behind the page before React renders. */
export const backgroundColorFor = (theme: ThemeId, systemPrefersDark: boolean): string =>
  theme === 'dark' || (theme === 'system' && systemPrefersDark)
    ? WINDOW_BACKGROUND.dark
    : WINDOW_BACKGROUND.light

const intersects = (a: Rectangle, b: Rectangle): boolean =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >= MIN_VISIBLE_PX &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >= MIN_VISIBLE_PX

/**
 * Turns a saved state into bounds that are guaranteed visible: size is clamped to the minimum and
 * to the largest work area; a position that no longer overlaps any display is dropped (centred).
 */
export const resolveInitialBounds = (
  saved: WindowState | undefined,
  workAreas: Rectangle[]
): Partial<Rectangle> & { width: number; height: number } => {
  const largest = workAreas.reduce<Rectangle | undefined>(
    (best, area) => (!best || area.width * area.height > best.width * best.height ? area : best),
    undefined
  )
  const maxWidth = largest?.width ?? Number.POSITIVE_INFINITY
  const maxHeight = largest?.height ?? Number.POSITIVE_INFINITY
  const width = Math.min(
    Math.max(saved?.width ?? DEFAULT_WINDOW_SIZE.width, MIN_WINDOW_SIZE.width),
    maxWidth
  )
  const height = Math.min(
    Math.max(saved?.height ?? DEFAULT_WINDOW_SIZE.height, MIN_WINDOW_SIZE.height),
    maxHeight
  )
  if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
    const candidate = { x: saved.x, y: saved.y, width, height }
    if (workAreas.some((area) => intersects(candidate, area))) return candidate
  }
  return { width, height }
}

const readSavedState = (db: DatabaseSync | null): WindowState | undefined => {
  if (!db) return undefined
  try {
    return getWindowState(db)
  } catch (error) {
    logAppError('window.restore', error)
    return undefined
  }
}

const readLaunchSettings = (db: DatabaseSync | null): AppSettings | undefined => {
  if (!db) return undefined
  try {
    return getSettings(db)
  } catch (error) {
    logAppError('window.launchSettings', error)
    return undefined
  }
}

export const createMainWindow = (options: MainWindowOptions): BrowserWindow => {
  const saved = readSavedState(options.db)
  const bounds = resolveInitialBounds(
    saved,
    screen.getAllDisplays().map((display) => display.workArea)
  )
  const isMac = process.platform === 'darwin'
  // The persisted theme travels on the initial URL (`?theme=`) so the renderer paints the right
  // theme on its first frame instead of guessing from the OS and flipping once settings load.
  const settings = readLaunchSettings(options.db)
  const theme = settings?.theme ?? 'system'
  const query: Record<string, string> = { theme }
  if (options.dbError) query.dbError = '1'

  const window = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    show: false,
    title: 'My PhD OS',
    backgroundColor: backgroundColorFor(theme, nativeTheme.shouldUseDarkColors),
    autoHideMenuBar: !isMac,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 18 } }
      : {}),
    ...(options.icon && process.platform === 'linux' ? { icon: options.icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      // macOS uses the OS spellchecker offline; elsewhere Electron's Hunspell would download
      // dictionaries from Google's CDN, which the privacy contract (ARCHITECTURE §0.5) forbids.
      spellcheck: process.platform === 'darwin',
      devTools: options.dev
    }
  })

  initializeMiniPosition(window, saved)
  if (settings?.startInMiniMode && !options.dbError) {
    // Resize while hidden, after the first navigation. Subsequent reloads still reset
    // the native mini session, and app:getInfo reports the actual state to React.
    window.webContents.once('did-navigate', () => {
      try {
        setMiniMode(window, true, saved?.isMaximized)
      } catch (error) {
        logAppError('window.mini.start', error)
      }
    })
  } else if (saved?.isMaximized) window.maximize()
  window.once('ready-to-show', () => window.show())
  attachWindowStatePersistence(window, options.db)

  if (options.rendererUrl) {
    const url = new URL(options.rendererUrl)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    void window.loadURL(url.href)
  } else {
    void window.loadFile(options.rendererIndex, { query })
  }
  return window
}

/**
 * Persists bounds + maximised flag (debounced) so the next launch restores them. Called by
 * `createMainWindow`, and again by the bootstrap when the database becomes available after a
 * successful `app:retryDatabase`.
 */
export const attachWindowStatePersistence = (
  window: BrowserWindow,
  db: DatabaseSync | null
): void => {
  if (!db || window.isDestroyed()) return
  let timer: ReturnType<typeof setTimeout> | null = null

  const save = (): void => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return
    try {
      setWindowState(db, windowStateForPersistence(window))
    } catch (error) {
      logAppError('window.persist', error)
    }
  }
  const flush = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    save()
  }
  const schedule = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(flush, PERSIST_DEBOUNCE_MS)
  }

  window.on('resize', schedule)
  window.on('move', schedule)
  window.on('maximize', flush)
  window.on('unmaximize', flush)
  window.on('close', flush)
  window.on('closed', () => {
    if (timer) clearTimeout(timer)
    logger.debug('[window] main window closed')
  })
}
