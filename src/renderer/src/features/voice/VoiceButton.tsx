import { useEffect, useRef, useState } from 'react'
import { Mic, Square, Settings2, AudioLines } from 'lucide-react'
import { instantToWallTime, wallTimeToInstant } from '@shared/dates'
import { timingIssue } from '@shared/voice/time'
import { parseCommand } from '@shared/voice/parse'
import { writesSchema, type VoiceAction } from '@shared/voice/types'
import type { Todo } from '@shared/types/todo'
import { useCommandListener } from '@renderer/app/commandBus'
import { navigate } from '@renderer/app/navigation'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription
} from '@renderer/components/ui/dialog'
import { Textarea } from '@renderer/components/ui/textarea'
import { api, onEvent } from '@renderer/lib/api'
import { toast } from '@renderer/lib/toast'
import { useFormat } from '@renderer/hooks/useFormat'
import { ReminderDialog } from '../reminders/ReminderDialog'
import { Options } from './VoiceOptions'
import { language, useVoiceStatus } from './queries'
import { Preview } from './Preview'

type Stage = 'closed' | 'starting' | 'listening' | 'stopping' | 'ready' | 'thinking' | 'saving'
export function VoiceButton(): React.JSX.Element {
  const [stage, setStage] = useState<Stage>('closed')
  const [transcript, setTranscript] = useState('')
  const [error, setError] = useState('')
  const [time, setTime] = useState('')
  const [reply, setReply] = useState<VoiceAction[]>()
  const [options, setOptions] = useState(false)
  const [alert, setAlert] = useState<{ todo: Todo; at: string }>()
  const operation = useRef(0)
  const pending = useRef<'capture' | 'cloud' | 'save' | null>(null)
  const format = useFormat()
  const locale = language()
  // Changing the language for the next request must not reprice the current draft.
  const [currency, setCurrency] = useState<'CNY' | 'USD'>(() =>
    language() === 'zh-CN' ? 'CNY' : 'USD'
  )
  const actions =
    reply ?? (transcript && time ? parseCommand(transcript, time, format.zone, currency) : null)
  const first = actions?.[0]
  const timeError = actions && timingIssue(actions, format.zone)
  const saving = stage === 'saving'
  const recording = stage === 'starting' || stage === 'listening' || stage === 'stopping'
  const working = saving || stage === 'thinking'
  const cancelPending = (): void => {
    operation.current++
    if (pending.current === 'capture' || pending.current === 'cloud')
      void api('voice:cancel').catch(() => undefined)
    pending.current = null
  }
  useEffect(() => cancelPending, [])
  const close = (): void => {
    cancelPending()
    setStage('closed')
    setTranscript('')
    setError('')
    setReply(undefined)
    setOptions(false)
  }
  const start = async (): Promise<void> => {
    if (pending.current || working || options || alert || recording) return
    pending.current = 'capture'
    const id = ++operation.current
    const spokenLanguage = language()
    const defaultCurrency = spokenLanguage === 'zh-CN' ? 'CNY' : 'USD'
    setStage('starting')
    setError('')
    if (!transcript) {
      setTime(new Date().toISOString())
      setCurrency(defaultCurrency)
    }
    try {
      const result = await api('voice:listen', { locale: spokenLanguage })
      if (id === operation.current) {
        setTranscript(result)
        setReply(undefined)
        setCurrency(defaultCurrency)
        setTime(new Date().toISOString())
      }
    } catch (e) {
      if (id === operation.current)
        setError((e as Error).message + (transcript ? ' Your previous transcript was kept.' : ''))
    } finally {
      if (id === operation.current) {
        pending.current = null
        setStage('ready')
      }
    }
  }
  const finish = (): void => {
    if (stage !== 'listening') return
    setStage('stopping')
    const id = operation.current
    void api('voice:stop').catch(() => {
      if (id !== operation.current || pending.current !== 'capture') return
      cancelPending()
      setStage('ready')
      setError('Could not finish listening. Try again.')
    })
  }
  useEffect(
    () =>
      onEvent('voice:listening', () =>
        setStage((stage) => (stage === 'starting' ? 'listening' : stage))
      ),
    []
  )
  useCommandListener('voice:toggle', () => {
    if (recording) finish()
    else void start()
  })
  const ask = async (): Promise<void> => {
    if (pending.current) return
    pending.current = 'cloud'
    const id = ++operation.current
    setStage('thinking')
    setError('')
    try {
      const result = await api('voice:interpret', { text: transcript, currency })
      if (id === operation.current) setReply(result)
    } catch (e) {
      if (id === operation.current) setError((e as Error).message)
    } finally {
      if (id === operation.current) {
        pending.current = null
        setStage('ready')
      }
    }
  }
  const apply = async (): Promise<void> => {
    if (pending.current || working || timeError || !first) return
    if (first.type === 'plan') {
      navigate('todos', { view: 'day', date: first.date })
      close()
      return
    }
    if (first.type === 'summary') {
      navigate('money', { period: first.period, date: instantToWallTime(time, format.zone).date })
      close()
      return
    }
    const validated = writesSchema.safeParse(actions)
    if (!validated.success) return
    pending.current = 'save'
    setStage('saving')
    setError('')
    try {
      const result = await api('voice:commit', validated.data)
      if (first.type === 'reminder' && result.reminderTodo) {
        setAlert({ todo: result.reminderTodo, at: wallTimeToInstant(first.at, format.zone) })
        toast('To-do saved. Confirm the alert in Apple Reminders.')
      } else {
        const view = (): void => {
          if (first.type === 'todo')
            navigate('todos', first.dueDate ? { view: 'day', date: first.dueDate } : {})
          else if (first.type === 'event') navigate('calendar', { date: first.start.slice(0, 10) })
          else if (first.type === 'expense' || first.type === 'income')
            navigate('money', { date: first.date })
        }
        toast(validated.data.length === 1 ? 'Saved' : validated.data.length + ' items saved', {
          action: { label: 'View', onClick: view }
        })
      }
      close()
    } catch (e) {
      pending.current = null
      setError((e as Error).message)
      setStage('ready')
    }
  }
  const label =
    first?.type === 'reminder'
      ? 'Save to-do & set alert'
      : first?.type === 'summary'
        ? 'Open Money'
        : first?.type === 'plan'
          ? 'Open day'
          : actions && actions.length > 1
            ? 'Save ' + actions.length + ' items'
            : 'Save'
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="app-no-drag text-ink-2"
        aria-haspopup="dialog"
        title="Voice command (⌘J)"
        aria-label="Voice command (⌘J)"
        onClick={() => void start()}
      >
        <Mic aria-hidden="true" />
        <span className="hidden min-[1150px]:inline">Speak</span>
      </Button>
      {stage !== 'closed' && !options && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !saving) close()
          }}
        >
          <DialogContent
            data-voice-command="true"
            size="lg"
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <div className="flex items-center justify-between gap-3">
              <DialogTitle>Voice command</DialogTitle>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Voice settings"
                disabled={working}
                onClick={() => {
                  if (recording) {
                    cancelPending()
                    setStage('ready')
                  }
                  setOptions(true)
                }}
              >
                <Settings2 aria-hidden="true" />
                {locale === 'zh-CN' ? 'Mandarin' : 'English'}
              </Button>
            </div>
            <DialogDescription className="sr-only">
              Speak to review an action before saving it.
            </DialogDescription>
            {recording ? (
              <div className="flex flex-col items-center gap-4 py-5" role="status">
                <AudioLines
                  className={
                    'size-12 stroke-[1.3] ' +
                    (stage === 'listening' ? 'motion-safe:animate-pulse' : 'text-ink-3')
                  }
                  aria-hidden="true"
                />
                <p className="text-xl">
                  {stage === 'starting'
                    ? 'Preparing on-device speech…'
                    : stage === 'stopping'
                      ? 'Finishing…'
                      : 'Listening…'}
                </p>
                <p className="text-center text-sm text-ink-3">
                  {stage === 'starting'
                    ? 'First use may download an Apple language model.'
                    : 'Ask what to do next, record an expense or set a reminder.'}
                </p>
              </div>
            ) : (
              <>
                <Textarea
                  className="min-h-14 text-base"
                  rows={2}
                  aria-label="Transcript"
                  placeholder="Speak again or correct your transcript"
                  maxLength={1200}
                  spellCheck={false}
                  autoComplete="off"
                  value={transcript}
                  disabled={working}
                  onChange={(e) => {
                    setTranscript(e.target.value)
                    setReply(undefined)
                    setError('')
                  }}
                />
                {actions && time && !timeError && (
                  <Preview
                    actions={actions}
                    today={instantToWallTime(time, format.zone).date}
                    close={close}
                  />
                )}
                {(error || timeError) && (
                  <p role="alert" className="text-sm text-signal">
                    {error || timeError}
                  </p>
                )}
                {transcript.trim() && (
                  <CloudButton
                    local={!reply}
                    parsed={!!actions}
                    disabled={working}
                    connect={() => setOptions(true)}
                    ask={() => void ask()}
                  />
                )}
              </>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={close} disabled={saving}>
                Cancel
              </Button>
              {recording ? (
                <Button onClick={finish} disabled={stage !== 'listening'}>
                  <Square className="fill-current" />
                  Finish
                </Button>
              ) : (
                <>
                  <Button variant="outline" disabled={working} onClick={() => void start()}>
                    <Mic />
                    Speak again
                  </Button>
                  {actions && (
                    <Button disabled={working || !!timeError} onClick={() => void apply()}>
                      {saving ? 'Saving…' : label}
                    </Button>
                  )}
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {options && <Options close={() => setOptions(false)} />}
      {alert && (
        <ReminderDialog
          target={{ kind: 'todo', id: alert.todo.id }}
          title={alert.todo.title}
          sourceDate={alert.todo.dueDate}
          initialAt={alert.at}
          close={() => setAlert(undefined)}
        />
      )}
    </>
  )
}

function CloudButton({
  parsed,
  local,
  disabled,
  connect,
  ask
}: {
  parsed: boolean
  local: boolean
  disabled: boolean
  connect: () => void
  ask: () => void
}): React.JSX.Element | null {
  const status = useVoiceStatus()
  if (!local) return <p className="text-meta text-ink-3">Qwen Plus · Review before saving</p>
  if (parsed && !status.data?.connected) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-meta text-ink-3">
      <span>
        {status.data?.connected
          ? 'Ask Qwen sends this transcript to Alibaba Cloud.'
          : 'No local match. Try a shorter request.'}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={status.data?.connected ? ask : connect}
      >
        {disabled ? 'Working…' : status.data?.connected ? 'Ask Qwen' : 'Set up Qwen'}
      </Button>
    </div>
  )
}
