import { create } from 'zustand'
import { api } from '@renderer/lib/api'
import { toastError } from '@renderer/lib/toast'

// Freeze the full layout at its last viewport so shrinking never resets a page's scroll position.
type Viewport = { width: number; height: number }
export const useMiniMode = create<Viewport | null>(() => null)
let pending = false

export async function enterMiniMode(): Promise<void> {
  if (pending || useMiniMode.getState()) return
  pending = true
  const size = { width: window.innerWidth, height: window.innerHeight }
  useMiniMode.setState(size, true)
  try {
    if (!(await api('app:miniMode', { enabled: true }))) useMiniMode.setState(null, true)
  } catch (error) {
    useMiniMode.setState(null, true)
    toastError(error, { title: 'Could not open mini mode' })
  } finally {
    pending = false
  }
}

/** Keep commands synchronous in the full window. A dialog must never open over the mini view. */
export function inFullWindow(action?: () => void): void {
  if (pending) return
  if (!useMiniMode.getState()) {
    action?.()
    return
  }
  pending = true
  void api('app:miniMode', { enabled: false })
    .then(() => {
      useMiniMode.setState(null, true)
      if (action) requestAnimationFrame(action)
    })
    .catch((error: unknown) => toastError(error, { title: 'Could not restore the window' }))
    .finally(() => {
      pending = false
    })
}
