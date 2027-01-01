import { ExternalLink, Globe2, RefreshCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { homepageUrlSchema } from '@shared/schemas/homepage'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { api, onEvent } from '@renderer/lib/api'
import { toastError } from '@renderer/lib/toast'
import { cn } from '@renderer/lib/utils'

function Configure({
  initial,
  done,
  cancel
}: {
  initial: string
  done: (url: string | null) => void
  cancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(initial)
  const [saving, setSaving] = useState(false)
  const parsed = homepageUrlSchema.safeParse(draft)
  async function save(url: string | null): Promise<void> {
    setSaving(true)
    try {
      done(await api('app:homepage', { action: 'set', url }))
    } catch (e) {
      toastError(e)
      setSaving(false)
    }
  }
  return (
    <DialogContent size="sm" data-homepage="">
      <DialogTitle>My homepage</DialogTitle>
      <DialogDescription>
        Save a public HTTPS address on this device. The page loads only when you open it.
      </DialogDescription>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (parsed.success && !saving) void save(parsed.data)
        }}
      >
        <label className="text-sm">
          Homepage URL
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            type="url"
            placeholder="https://example.github.io/"
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
          />
        </label>
        {!!draft && !parsed.success && (
          <p className="text-sm text-signal">
            Use a public HTTPS address without sign-in details, a port, query or fragment.
          </p>
        )}
        <DialogFooter>
          {initial && (
            <Button
              className="mr-auto"
              variant="ghost"
              disabled={saving}
              onClick={() => void save(null)}
            >
              Remove link
            </Button>
          )}
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!parsed.success || saving}>
            Save and open
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

function Viewer({
  url,
  edit,
  close
}: {
  url: string
  edit: () => void
  close: () => void
}): React.JSX.Element {
  const [container, setSurface] = useState<HTMLDivElement | null>(null)
  const [id, refresh] = useState(() => crypto.randomUUID())
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [link, setLink] = useState<string>()
  const dismiss = useRef(close)
  useEffect(() => {
    dismiss.current = close
  }, [close])
  const reload = (): void => {
    setLink(undefined)
    setState('loading')
    refresh(crypto.randomUUID())
  }
  const external = (address: string): void => {
    void api('app:openExternal', { url: address })
      .then(() => setLink(undefined))
      .catch(toastError)
  }
  useEffect(() => {
    if (!container) return
    let active = true
    let attached = false
    const off = onEvent('app:homepageEvent', (notice) => {
      if (notice.id !== id) return
      if (notice.kind === 'close') dismiss.current()
      else if (notice.kind === 'link') setLink(notice.url)
      else setState(notice.kind)
    })
    // The isolated native view follows the dialog's inner edge, including after a resize.
    const fit = (): void => {
      const rect = container.getBoundingClientRect()
      if (!active || !rect.width || !rect.height) return
      const bounds = {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
      const action = attached ? 'resize' : 'open'
      attached = true
      void api('app:homepage', { action, id, bounds }).catch(() => {
        if (active) setState('error')
      })
    }
    const observer = new ResizeObserver(fit)
    observer.observe(container)
    window.addEventListener('resize', fit)
    return () => {
      active = false
      off()
      observer.disconnect()
      window.removeEventListener('resize', fit)
      if (attached) void api('app:homepage', { action: 'close', id }).catch(toastError)
    }
  }, [id, container])
  return (
    <DialogContent
      hideClose
      data-homepage=""
      aria-describedby={undefined}
      className="flex h-[calc(100vh-3rem)] w-[calc(100vw-3rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1200px] sm:p-0"
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
        <Globe2 aria-hidden className="size-4 text-ink-3" />
        <DialogTitle className="shrink-0 text-lead">My homepage</DialogTitle>
        <button
          className="min-w-0 truncate px-2 text-sm text-ink-2 hover:underline"
          title={'Edit homepage · ' + url}
          aria-label="Edit homepage URL"
          onClick={edit}
        >
          {new URL(url).hostname}
        </button>
        <Button
          className="ml-auto"
          size="icon"
          variant="ghost"
          aria-label="Refresh homepage"
          title="Refresh homepage"
          onClick={reload}
        >
          <RefreshCw
            aria-hidden
            className={state === 'loading' ? 'motion-safe:animate-spin' : ''}
          />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => external(url)}>
          Open in browser <ExternalLink aria-hidden />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Close homepage"
          title="Close homepage (Esc)"
          onClick={close}
        >
          <X aria-hidden />
        </Button>
      </div>
      {link && (
        <div className="flex h-11 shrink-0 items-center gap-3 bg-wash px-4 text-sm">
          <span className="truncate" title={link}>
            {link}
          </span>
          <Button size="sm" className="ml-auto shrink-0" onClick={() => external(link)}>
            Open link in browser
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLink(undefined)}>
            Dismiss
          </Button>
        </div>
      )}
      <div ref={setSurface} className="grid min-h-0 flex-1 place-items-center text-sm text-ink-2">
        {state === 'loading' && <span role="status">Loading homepage…</span>}
        {state === 'error' && (
          <div role="alert" className="space-y-3 text-center">
            <p>Couldn’t load your homepage. Check the address or your connection.</p>
            <Button variant="outline" onClick={reload}>
              Try again
            </Button>
          </div>
        )}
        {state === 'ready' && (
          <button
            className="sr-only"
            onFocus={() => void api('app:homepage', { action: 'focus', id }).catch(toastError)}
          >
            Focus homepage content
          </button>
        )}
      </div>
    </DialogContent>
  )
}

export function Homepage({ collapsed }: { collapsed: boolean }): React.JSX.Element {
  const [url, setUrl] = useState<string>()
  const [editing, setEditing] = useState(false)
  const close = (): void => {
    setUrl(undefined)
    setEditing(false)
  }
  const open = async (): Promise<void> => {
    try {
      setUrl((await api('app:homepage', { action: 'get' })) ?? '')
    } catch (e) {
      toastError(e)
    }
  }
  return (
    <>
      <button
        type="button"
        className={cn(
          'mb-2 flex h-9 shrink-0 items-center gap-3 text-sm text-ink-2 hover:bg-hover hover:text-ink focus-visible:outline-offset-[-2px]',
          collapsed ? 'justify-center' : 'mr-3 rounded-r-sm pl-7'
        )}
        onClick={() => void open()}
        aria-label="My homepage"
        aria-haspopup="dialog"
        title={collapsed ? 'My homepage' : undefined}
      >
        <Globe2 className="size-4 text-ink-3" aria-hidden />
        {!collapsed && <span>My homepage</span>}
      </button>
      <Dialog
        open={url !== undefined}
        onOpenChange={(v) => {
          if (!v) close()
        }}
      >
        {url !== undefined &&
          (editing || !url ? (
            <Configure
              initial={url}
              done={(v) => {
                if (!v) close()
                else {
                  setEditing(false)
                  setUrl(v)
                }
              }}
              cancel={() => (url ? setEditing(false) : close())}
            />
          ) : (
            <Viewer url={url} edit={() => setEditing(true)} close={close} />
          ))}
      </Dialog>
    </>
  )
}
