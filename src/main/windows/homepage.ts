import { session, WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
import { AppError } from '@shared/errors'
import type { EventPayload } from '@shared/ipc/events'
import { homepageUrlSchema, type HomepageRequest } from '@shared/schemas/homepage'
import { getMeta, setMeta } from '../database/repositories/appMeta'
import type { HandlerContext } from '../ipc/registry'
import { validateExternalUrl } from '../security/openExternal'
import { installPermissionPolicy } from '../security/permissions'

type Notice = EventPayload<'app:homepageEvent'>
type Preview = {
  id: string
  dispose: () => void
  fit: (bounds: Rectangle) => void
  focus: () => void
}
const previews = new WeakMap<BrowserWindow, Preview>()

/** Remote documents never run in the application renderer or share its session or bridge. */
function preview(host: BrowserWindow, url: string, id: string, bounds: Rectangle): void {
  const site = new URL(url)
  const isolated = session.fromPartition('homepage', { cache: false })
  installPermissionPolicy(isolated)
  isolated.webRequest.onBeforeRequest((request, respond) => {
    const target = new URL(request.url)
    const { resourceType: kind } = request
    const local = target.origin === site.origin && target.protocol === 'https:'
    const font =
      (kind === 'stylesheet' && target.origin === 'https://fonts.googleapis.com') ||
      (kind === 'font' && target.origin === 'https://fonts.gstatic.com')
    const allowed =
      kind === 'mainFrame'
        ? target.href === site.href
        : (local && ['image', 'media', 'stylesheet', 'font', 'script', 'xhr'].includes(kind)) ||
          font
    respond({ cancel: !allowed || !['GET', 'HEAD'].includes(request.method) })
  })
  const view = new WebContentsView({
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      devTools: false,
      disableDialogs: true,
      spellcheck: false,
      navigateOnDragDrop: false
    }
  })
  const remote = view.webContents
  const parent = host.webContents
  let disposed = false
  let ready = false
  const notify = (kind: Notice['kind'], link?: string): void => {
    if (!disposed && !parent.isDestroyed())
      parent.send('app:homepageEvent', {
        id,
        kind,
        ...(link ? { url: link } : {})
      } satisfies Notice)
  }
  // Never send an automatic popup to the user's default browser. Let the local toolbar
  // show the destination for an explicit click, keeping the preview on the homepage.
  const link = (href: string): void => {
    if (!ready || disposed) return
    try {
      const parsed = validateExternalUrl(href)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') notify('link', parsed.href)
    } catch {
      /* Files, credentials and custom schemes stay blocked. */
    }
  }
  const fit = (rect: Rectangle): void => {
    if (disposed || host.isDestroyed()) return
    const zoom = parent.getZoomFactor()
    const size = host.getContentBounds()
    const x = Math.max(0, Math.round(rect.x * zoom))
    const y = Math.max(48, Math.round(rect.y * zoom))
    const width = Math.min(size.width - x, Math.round(rect.width * zoom))
    const height = Math.min(size.height - y, Math.round(rect.height * zoom))
    if (width > 0 && height > 0) view.setBounds({ x, y, width, height })
  }
  const blockDownload = (event: Electron.Event): void => event.preventDefault()
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    clearTimeout(timeout)
    previews.delete(host)
    isolated.removeListener('will-download', blockDownload)
    parent.removeListener('did-start-loading', dispose)
    parent.removeListener('render-process-gone', dispose)
    host.removeListener('closed', dispose)
    if (!host.isDestroyed()) host.contentView.removeChildView(view)
    if (!remote.isDestroyed()) remote.close({ waitForBeforeUnload: false })
  }
  const fail = (): void => {
    notify('error')
    dispose()
  }
  const timeout = setTimeout(fail, 20_000)
  previews.set(host, {
    id,
    dispose,
    fit,
    focus: () => {
      if (ready && !remote.isDestroyed()) remote.focus()
    }
  })
  parent.once('did-start-loading', dispose)
  parent.once('render-process-gone', dispose)
  host.once('closed', dispose)
  isolated.on('will-download', blockDownload)
  remote.on('will-frame-navigate', (event) => {
    event.preventDefault()
    if (event.isMainFrame) link(event.url)
  })
  remote.on('will-redirect', (event) => event.preventDefault())
  remote.setWindowOpenHandler(({ url }) => {
    link(url)
    return { action: 'deny' }
  })
  remote.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault()
      parent.focus()
      notify('close')
    }
  })
  remote.once('render-process-gone', fail)
  remote.on('did-fail-load', (_event, _code, _description, _url, mainFrame) => {
    if (mainFrame && !ready) fail()
  })
  remote.once('destroyed', fail)
  remote.once('did-navigate', (_event, _url, status) => {
    if (status >= 400) fail()
  })
  // Mount only once the document is readable. Keep the local loading/error UI visible until then.
  remote.once('dom-ready', () => {
    if (disposed) return
    clearTimeout(timeout)
    ready = true
    host.contentView.addChildView(view)
    notify('ready')
  })
  fit(bounds)
  void remote.loadURL(url, { extraHeaders: 'Cache-Control: no-cache\n' }).catch(() => {
    if (!ready) fail()
  })
}

export function homepage(request: HomepageRequest, ctx: HandlerContext): string | null {
  const host = ctx.window
  if (!host || host.isDestroyed()) throw new AppError('IO', 'No window is available.')
  const current = previews.get(host)
  if (request.action === 'set') {
    current?.dispose()
    setMeta(ctx.db, 'homepageUrl', request.url ?? '')
    return request.url
  }
  if (request.action === 'get' || request.action === 'open') {
    const url = homepageUrlSchema.safeParse(getMeta(ctx.db, 'homepageUrl')).data ?? null
    if (request.action === 'open') {
      current?.dispose()
      if (!url) throw new AppError('INVALID_URL', 'Set your homepage first.')
      preview(host, url, request.id, request.bounds)
    }
    return url
  }
  if (request.id === current?.id) {
    if (request.action === 'close') current.dispose()
    else if (request.action === 'resize') current.fit(request.bounds)
    else current.focus()
  }
  return null
}
