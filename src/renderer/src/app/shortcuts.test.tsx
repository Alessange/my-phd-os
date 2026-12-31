import { act, fireEvent, render, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_SHORTCUT_ORDER } from '@shared/constants/shortcuts'
import { getPlatform } from '@renderer/hooks/usePlatform'
import { windowApi } from '../../../../tests/setup/renderer'
import { useCommandListener } from './commandBus'
import { useCommandPalette } from './commands'
import { useNavigation } from './navigation'
import { useRegisterQuickCreate } from './quickCreate'
import { useGlobalShortcuts } from './shortcuts'

const press = (key: string): void => {
  const modifier = getPlatform().isMac ? { metaKey: true } : { ctrlKey: true }
  fireEvent.keyDown(window, { key, ...modifier })
}

describe('shortcut and menu dispatch', () => {
  beforeEach(() => {
    useNavigation.setState({ page: 'habits', params: {}, hydrated: false })
    useCommandPalette.setState({ open: false })
  })

  it('protects a draft even when focus is on Save, then accepts commands after closing', () => {
    const create = vi.fn()
    const voice = vi.fn()
    const importIcs = vi.fn()
    renderHook(() => {
      useGlobalShortcuts()
      useRegisterQuickCreate('habits', create)
      useCommandListener('voice:toggle', voice)
      useCommandListener('import-ics', importIcs)
    })
    const { getByRole, unmount } = render(
      <div data-slot="dialog-content" data-state="open">
        <input defaultValue="Draft" />
        <button>Save</button>
      </div>
    )
    getByRole('button').focus()
    for (const key of ['n', '1', ',', 'k', 'j', 'i']) press(key)
    act(() => {
      windowApi.emit('app:command', { command: 'quickCreate' })
      windowApi.emit('app:command', { command: 'goToPage', args: { page: 'todos' } })
      windowApi.emit('app:navigate', { page: 'settings', params: { section: 'about' } })
    })
    expect(create).not.toHaveBeenCalled()
    expect(voice).not.toHaveBeenCalled()
    expect(importIcs).not.toHaveBeenCalled()
    expect(useNavigation.getState().page).toBe('habits')
    expect(useCommandPalette.getState().open).toBe(false)

    unmount()
    press('n')
    act(() => windowApi.emit('app:command', { command: 'quickCreate' }))
    expect(create).toHaveBeenCalledTimes(2)
    press('i')
    expect(importIcs).toHaveBeenCalledOnce()
    act(() => windowApi.emit('app:navigate', { page: 'settings', params: { section: 'about' } }))
    expect(useNavigation.getState()).toMatchObject({
      page: 'settings',
      params: { section: 'about' }
    })
  })

  it('keeps page shortcuts, palette toggling and quick capture outside editors', () => {
    const add = vi.fn()
    renderHook(() => {
      useGlobalShortcuts()
      useCommandListener('todos:create', add)
    })
    for (const [index, page] of PAGE_SHORTCUT_ORDER.entries()) {
      press(String(index + 1))
      expect(useNavigation.getState().page).toBe(page)
    }
    press('t')
    expect(add).toHaveBeenCalledOnce()
    press('k')
    expect(useCommandPalette.getState().open).toBe(true)
    render(
      <div data-slot="dialog-content" data-state="open">
        <input data-slot="command-input" />
      </div>
    )
    press('k')
    expect(useCommandPalette.getState().open).toBe(false)
    act(() => windowApi.emit('app:command', { command: 'goToPage', args: { page: 'todos' } }))
    expect(useNavigation.getState().page).toBe('todos')
  })

  it('lets voice start and finish by shortcut or menu while keeping its own dialog open', () => {
    const voice = vi.fn()
    renderHook(() => {
      useGlobalShortcuts()
      useCommandListener('voice:toggle', voice)
    })
    render(
      <div data-slot="dialog-content" data-state="open" data-voice-command="true">
        <textarea defaultValue="Transcript" />
      </div>
    )
    press('j')
    act(() => windowApi.emit('app:command', { command: 'voice' }))
    expect(voice).toHaveBeenCalledTimes(2)
    press('1')
    expect(useNavigation.getState().page).toBe('habits')
  })
})
