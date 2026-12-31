import { useState } from 'react'
import { language, useVoiceStatus } from './queries'
import { api } from '@renderer/lib/api'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@renderer/components/ui/dialog'
import { SettingRow } from '../settings/components/GeneralSection'
import type { VoiceLocale } from '@shared/voice/types'

export function VoiceOptions(): React.JSX.Element | null {
  const { isMac } = usePlatform()
  const [open, setOpen] = useState(false)
  if (!isMac) return null
  return (
    <SettingRow label="Voice commands" description="Press ⌘J to speak. No API key required.">
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Voice settings
      </Button>
      {open && <Options close={() => setOpen(false)} />}
    </SettingRow>
  )
}

export function Options({ close }: { close: () => void }): React.JSX.Element {
  const status = useVoiceStatus()
  const [locale, setLocale] = useState(language)
  const [key, setKey] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (value: string | null): Promise<void> => {
    setBusy(true)
    try {
      await api('voice:key', { key: value })
      setKey('')
      await status.refetch()
      setMessage(value ? 'Key saved. Choose Ask Qwen on a transcript to use it.' : 'Key removed.')
    } catch {
      setMessage('Could not save changes. Check the API key and your Mac keychain.')
    } finally {
      setBusy(false)
    }
  }
  const info = status.data
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Voice settings</DialogTitle>
          <DialogDescription>
            Speech recognition runs on this Mac. The first use of a language may download an Apple
            speech model.
          </DialogDescription>
        </DialogHeader>
        <SegmentedControl
          aria-label="Spoken language"
          value={locale}
          onValueChange={(next: VoiceLocale) => {
            setLocale(next)
            localStorage.setItem('voiceLanguage', next)
          }}
          options={[
            { value: 'zh-CN', label: 'Mandarin' },
            { value: 'en-US', label: 'English' }
          ]}
        />
        <div className="flex flex-col gap-3 border-t border-line pt-5">
          <h3 className="text-lg">
            Qwen Plus <span className="text-sm text-ink-3">· Optional</span>
          </h3>
          <p className="text-sm text-ink-2">
            Only “Ask Qwen” sends your transcript, local time and default currency to Alibaba Cloud
            in Beijing. Your audio and other records stay here.
          </p>
          {info?.connected ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">Beijing API key saved</span>
              <Button size="sm" disabled={busy} variant="outline" onClick={() => void save(null)}>
                Remove key
              </Button>
            </div>
          ) : (
            <div className="flex items-end gap-3">
              <Input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="Bailian Beijing API key"
                placeholder="Bailian Beijing API key"
                maxLength={243}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <Button
                size="sm"
                disabled={busy || !/^sk-[a-zA-Z0-9_-]{8,240}$/.test(key.trim())}
                onClick={() => void save(key.trim())}
              >
                Save key
              </Button>
            </div>
          )}
          {info && (
            <p className="text-meta text-ink-3">
              Estimated this month · ¥{info.estimate.toFixed(3)} of ¥{info.budget}. Local limit for
              this app only. {info.estimate >= 25 ? 'Near the limit. ' : ''}Check Bailian for actual
              charges.
            </p>
          )}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button disabled={busy} onClick={close}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
