import { useRef, useState } from 'react'
import type { AppSettings } from '@shared/types/settings'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { useSettings } from '@renderer/hooks/useSettings'
import { AmountFields } from './EntryForm'
import { latestCurrency, parseCents } from './ledger'
import { useMoney } from './queries'

interface Props {
  close: () => void
  initialCurrency?: string
}

export function IncomeGoalDialog({ close, initialCurrency }: Props): React.JSX.Element {
  const { settings, isLoaded, error, refetch } = useSettings()
  const entries = useMoney()
  if (!isLoaded || (!initialCurrency && entries.isPending)) {
    return (
      <Dialog open onOpenChange={(open) => !open && close()}>
        <DialogContent size="sm">
          <DialogTitle>Monthly income goal</DialogTitle>
          <DialogDescription>
            {error ? 'Could not load your settings.' : 'Loading your goal…'}
          </DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            {!!error && <Button onClick={refetch}>Try again</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <GoalForm
      close={close}
      goal={settings.incomeGoal}
      initialCurrency={initialCurrency ?? latestCurrency(entries.data ?? [])}
    />
  )
}

function GoalForm({
  close,
  goal,
  initialCurrency
}: Props & { goal: AppSettings['incomeGoal']; initialCurrency: string }): React.JSX.Element {
  const { updateSettings, isSaving } = useSettings()
  const [currency, setCurrency] = useState(goal?.currency ?? initialCurrency)
  const [value, setValue] = useState(() => {
    if (!goal) return ''
    // Keep the last cent exact even at the upper bound of safe integers.
    const digits = String(goal.amountCents).padStart(3, '0')
    return digits.slice(0, -2) + '.' + digits.slice(-2)
  })
  const cents = parseCents(value)
  const submitting = useRef(false)
  const save = async (incomeGoal: AppSettings['incomeGoal']): Promise<void> => {
    if (submitting.current) return
    submitting.current = true
    if (await updateSettings({ incomeGoal })) close()
    else submitting.current = false
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !submitting.current && close()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Monthly income goal</DialogTitle>
          <DialogDescription>
            Track your gross income in {currency}. Progress resets on the first of each month.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault()
            if (cents) void save({ currency, amountCents: cents })
          }}
        >
          <AmountFields
            id="goal"
            value={value}
            setValue={setValue}
            currency={currency}
            setCurrency={setCurrency}
            disabled={isSaving}
          />
          <DialogFooter>
            {goal && (
              <Button
                className="sm:mr-auto"
                variant="destructive"
                disabled={isSaving}
                onClick={() => void save(null)}
              >
                Remove goal
              </Button>
            )}
            <Button variant="ghost" disabled={isSaving} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving || !cents}>
              Save goal
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
