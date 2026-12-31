import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { dispatchCommand } from '@renderer/app/commandBus'
import { renderWithProviders } from '@renderer/test/renderWithProviders'
import { windowApi } from '../../../../../tests/setup/renderer'
import { VoiceButton } from './VoiceButton'

const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const calls = (channel: string): number =>
  windowApi.invoke.mock.calls.filter(([name]) => name === channel).length
beforeEach(() => {
  localStorage.removeItem('voiceLanguage')
  windowApi.respond('voice:status', { connected: true, budget: 30, estimate: 0 })
  windowApi.respond('voice:listen', '午饭38')
  windowApi.respond('voice:cancel', { ok: true })
  windowApi.respond('voice:commit', {})
  renderWithProviders(<VoiceButton />)
})
afterEach(() => {
  localStorage.removeItem('voiceLanguage')
})

it('keeps the previous transcript when the next recording fails and never saves automatically', async () => {
  await userEvent.click(button(/^Voice command/))
  await screen.findByDisplayValue('午饭38')
  windowApi.respond('voice:listen', () => {
    throw new Error('No speech detected.')
  })
  await userEvent.click(button('Speak again'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Your previous transcript was kept.')
  expect(screen.getByLabelText('Transcript')).toHaveValue('午饭38')
  expect(screen.getByText(/¥38\.00/)).toBeVisible()
  expect(calls('voice:commit')).toBe(0)
  expect(calls('voice:interpret')).toBe(0)
})

it('uses the capture language for the current amount even after a settings change', async () => {
  await userEvent.click(button(/^Voice command/))
  await screen.findByDisplayValue('午饭38')
  await userEvent.click(button('Voice settings'))
  await userEvent.click(screen.getByRole('radio', { name: 'English' }))
  await userEvent.click(button('Done'))
  expect(await screen.findByText(/¥38\.00/)).toBeVisible()
  await userEvent.click(button('Save'))
  expect(windowApi.invoke).toHaveBeenCalledWith('voice:commit', [
    expect.objectContaining({ currency: 'CNY', amountCents: 3800 })
  ])
})

it('coalesces repeated shortcut dispatches, and cancels an outstanding cloud request when dismissed', async () => {
  act(() => {
    dispatchCommand('voice:toggle')
    dispatchCommand('voice:toggle')
  })
  await screen.findByDisplayValue('午饭38')
  expect(calls('voice:listen')).toBe(1)
  let done!: () => void
  windowApi.respond(
    'voice:interpret',
    () =>
      new Promise((resolve) => {
        done = () => resolve([{ type: 'todo', title: 'Late reply' }])
      })
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Ask Qwen' }))
  await userEvent.click(button('Cancel'))
  expect(calls('voice:cancel')).toBe(1)
  await act(async () => {
    done()
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(calls('voice:commit')).toBe(0)
})
