import { AppError } from '@shared/errors'
import { commitVoice } from '../../assistant/commit'
import { status, storeKey, loadKey, interpret } from '../../assistant/cloud'
import { getSettings } from '../../database/repositories/settings'
import { stopVoice, transcribeVoice } from '../../voice'
import type { Handlers } from '../registry'
import { OK } from './shared'

let current: AbortController | undefined
export function cancelVoice(): void {
  current?.abort()
  current = undefined
}
export const voiceHandlers = {
  'voice:listen': async ({ locale }, ctx) => {
    if (current) throw new AppError('CONFLICT', 'A voice command is already in progress.')
    const controller = new AbortController()
    current = controller
    const win = ctx.window
    try {
      return await transcribeVoice(locale, controller.signal, () => {
        if (!controller.signal.aborted && win && !win.isDestroyed())
          win.webContents.send('voice:listening', { ready: true })
      })
    } finally {
      if (current === controller) current = undefined
    }
  },
  'voice:stop': () => {
    if (current) stopVoice()
    return OK
  },
  'voice:cancel': () => {
    cancelVoice()
    return OK
  },
  'voice:status': (_, ctx) => status(ctx.db, ctx.paths.userData, ctx.now()),
  'voice:key': async ({ key }, ctx) => {
    cancelVoice()
    await storeKey(ctx.paths.userData, key)
    return status(ctx.db, ctx.paths.userData, ctx.now())
  },
  'voice:interpret': async ({ text, currency }, ctx) => {
    if (current) throw new AppError('CONFLICT', 'A voice command is already in progress.')
    const controller = new AbortController()
    current = controller
    try {
      const auth = await loadKey(ctx.paths.userData)
      return await interpret(
        ctx.db,
        auth,
        text,
        currency,
        ctx.now(),
        getSettings(ctx.db).timezone,
        controller.signal
      )
    } finally {
      if (current === controller) current = undefined
    }
  },
  'voice:commit': (actions, ctx) => commitVoice(ctx.db, actions, ctx.now())
} satisfies Partial<Handlers>
