import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from './alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './sheet'

/**
 * CLASS-NAME CONTRACTS, NOT LAYOUT PROOF. jsdom has no layout engine, so nothing here can show that
 * a row fits; these only pin the CSS decisions that the "Add conference" bug came down to. The proof
 * that the picker really fits its dialog is tests/e2e/conference-picker.spec.ts (it measures boxes
 * in Chromium). See Decision 71 in docs/ARCHITECTURE.md.
 *
 * The decision: a dialog is `display: grid` and its single implicit column is `auto`, which grows
 * to the widest `white-space: nowrap` line inside (every `truncate` row of a list), while the
 * dialog's own `overflow` then clips the part that sticks out. Pinning the column to the dialog's
 * width (`grid-cols-[minmax(0,1fr)]`, or `grid-cols-1`) makes `truncate` and `min-w-0` work again.
 */
const PINNED_COLUMN = /(?:^|\s)grid-cols-(?:1|\[minmax\(0,1fr\)\])(?:\s|$)/

const classesOf = (element: HTMLElement): string[] => element.className.split(/\s+/).filter(Boolean)

describe('overlay content that is a grid pins its column to its own width', () => {
  it('DialogContent (every size, and when a caller overrides rows or overflow)', () => {
    for (const size of ['sm', 'md', 'lg', 'xl'] as const) {
      const { unmount } = render(
        <Dialog open>
          <DialogContent size={size} className="grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Body</DialogDescription>
          </DialogContent>
        </Dialog>
      )
      const content = screen.getByRole('dialog')
      expect(classesOf(content), `size ${size}`).toContain('grid')
      expect(content.className, `size ${size}`).toMatch(PINNED_COLUMN)
      unmount()
    }
  })

  it('AlertDialogContent', () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>Title</AlertDialogTitle>
          <AlertDialogDescription>Body</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>
    )
    const content = screen.getByRole('alertdialog')
    expect(classesOf(content)).toContain('grid')
    expect(content.className).toMatch(PINNED_COLUMN)
    expect(content).toHaveClass('max-h-[calc(100vh-3rem)]', 'overflow-y-auto')
  })
})

describe('a name without a break opportunity (a pasted link) wraps instead of leaving the panel', () => {
  const LINK = 'https://docs.example.org/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit'

  it('DialogTitle and AlertDialogTitle may break inside a word', () => {
    const dialog = render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>{LINK}</DialogTitle>
          <DialogDescription>Body</DialogDescription>
        </DialogContent>
      </Dialog>
    )
    expect(classesOf(screen.getByRole('heading', { name: LINK }))).toContain('break-words')
    dialog.unmount()

    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>{LINK}</AlertDialogTitle>
          <AlertDialogDescription>Body</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>
    )
    expect(classesOf(screen.getByRole('heading', { name: LINK }))).toContain('break-words')
  })

  it('SheetContent breaks anywhere, so the rows inside it can shrink as well', () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>{LINK}</SheetTitle>
          <SheetDescription>Body</SheetDescription>
        </SheetContent>
      </Sheet>
    )
    expect(screen.getByRole('dialog').className).toContain('[overflow-wrap:anywhere]')
  })
})

describe('a long Select value may shrink', () => {
  it('SelectValue carries the slot the trigger targets, so the text ends in an ellipsis', () => {
    render(
      <Select defaultValue="long">
        <SelectTrigger aria-label="Source">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="long">university_academic_calendar_export_2026.ics</SelectItem>
        </SelectContent>
      </Select>
    )
    const trigger = screen.getByRole('combobox', { name: 'Source' })
    // Radix's own `Value` sets no data-slot, which left these trigger rules matching nothing.
    expect(trigger.querySelector('[data-slot="select-value"]')).not.toBeNull()
    expect(trigger.className).toContain('*:data-[slot=select-value]:min-w-0')
    expect(trigger.className).toContain('*:data-[slot=select-value]:truncate')
  })
})
