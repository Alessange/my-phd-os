import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { EventInput } from '@fullcalendar/core'
import { useFormat } from '@renderer/hooks/useFormat'
import type { FcExtendedProps } from '../lib/fcEvents'
import { sourceHue } from '../lib/source'

interface Mark {
  key: string
  anchor: HTMLElement
}

/** A single preview for the entire grid. The focusable element belongs to FullCalendar,
 * so listen on the board, including when it recycles its own event anchors. */
export function EventPreview({
  events,
  children
}: {
  events: EventInput[]
  children: ReactNode
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [mark, setMark] = useState<Mark>()
  const format = useFormat()
  useEffect(() => {
    const board = root.current!
    let timer: number | undefined
    let current: HTMLElement | undefined
    const clear = (): void => {
      window.clearTimeout(timer)
      current = undefined
      setMark(undefined)
    }
    const show = (ev: MouseEvent | FocusEvent): void => {
      if (!(ev.target instanceof Element) || ('buttons' in ev && ev.buttons)) return
      const anchor = ev.target.closest<HTMLElement>('.fc-event:not(.fc-event-mirror)')
      if (!anchor || current === anchor) return
      const key = anchor.querySelector<HTMLElement>('[data-occurrence]')?.dataset.occurrence
      if (!key || (ev.type === 'focusin' && !anchor.matches(':focus-visible'))) return
      clear()
      current = anchor
      timer = window.setTimeout(
        () => {
          if (anchor.isConnected) setMark({ key, anchor })
        },
        ev.type === 'focusin' ? 0 : 260
      )
    }
    const leave = (ev: MouseEvent): void => {
      if (current && (!(ev.relatedTarget instanceof Node) || !current.contains(ev.relatedTarget)))
        clear()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') clear()
    }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    board.addEventListener('mouseover', show, options)
    board.addEventListener('mouseout', leave, options)
    board.addEventListener('focusin', show, options)
    board.addEventListener('focusout', clear, options)
    window.addEventListener('scroll', clear, { ...options, capture: true })
    window.addEventListener('pointerdown', clear, true)
    window.addEventListener('keydown', key, options)
    window.addEventListener('resize', clear, options)
    window.addEventListener('blur', clear, options)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      window.removeEventListener('pointerdown', clear, true)
    }
  }, [])
  const event = mark && events.find((e) => e.id === mark.key)
  const props = event?.extendedProps as FcExtendedProps | undefined
  const preview = (): ReactNode => {
    if (!mark || !event || !props || !mark.anchor.isConnected) return null
    const rect = mark.anchor.getBoundingClientRect()
    const width = 296
    const left =
      rect.right + width + 12 < window.innerWidth
        ? rect.right + 8
        : Math.max(8, rect.left - width - 8)
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 192))
    const source = props.source ?? (props.sourceManaged ? 'Read-only calendar' : 'My PhD OS')
    const start = String(event.start)
    const end = String(event.end)
    const time = event.allDay
      ? format.formatDateRange(start, end, { allDay: true })
      : format.formatTime(start) +
        ' – ' +
        (format.formatDate(start) === format.formatDate(end)
          ? format.formatTime(end)
          : format.formatDateTime(end)) +
        ' ' +
        format.formatZoneLabel(start)
    return createPortal(
      <div
        role="tooltip"
        className={
          'floating pointer-events-none fixed z-50 flex flex-col gap-1 rounded-lg px-4 py-3 calendar-tone-' +
          sourceHue(source)
        }
        style={{ top, left, width }}
      >
        <div className="flex items-center gap-1.5 text-meta text-ink-2">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: 'var(--source-hue)' }}
          />
          <span className="truncate">{source}</span>
        </div>
        <div className="line-clamp-3 text-[18px] leading-5 text-ink [overflow-wrap:anywhere]">
          {event.title}
        </div>
        <div className="tabular text-sm text-ink-2">{time}</div>
        {(props.cancelled || props.conflict || props.invited) && (
          <p className="text-sm text-signal">
            {[
              props.cancelled && 'Cancelled',
              props.conflict && 'Schedule conflict',
              props.invited && 'Awaiting reply'
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </div>,
      document.body
    )
  }
  return (
    <div className="h-full min-h-0" data-testid="calendar-board" ref={root}>
      {children}
      {preview()}
    </div>
  )
}
