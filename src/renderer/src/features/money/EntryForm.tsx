import { useRef, useState } from 'react'
import { MONEY_CURRENCIES, type MoneyEntry } from '@shared/types/activity'
import { isAllDayDate } from '@shared/dates'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { parseCents } from './ledger'
import { useCreateEntry } from './queries'

type Currency = (typeof MONEY_CURRENCIES)[number]

export function CurrencySelect({
  value,
  onChange,
  bare = false
}: {
  value: string
  onChange: (currency: Currency) => void
  bare?: boolean
}): React.JSX.Element {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        id={bare ? undefined : 'entry-currency'}
        aria-label="Currency"
        variant={bare ? 'bare' : 'field'}
        className={bare ? '' : 'w-full'}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {MONEY_CURRENCIES.map((code) => (
          <SelectItem key={code} value={code}>
            {code}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function EntryForm({
  today,
  initialCurrency,
  close
}: {
  today: string
  initialCurrency: string
  close: (entry?: MoneyEntry) => void
}): React.JSX.Element {
  const [kind, setKind] = useState<MoneyEntry['kind']>('expense')
  const [currency, setCurrency] = useState<Currency>(
    () => MONEY_CURRENCIES.find((code) => code === initialCurrency) ?? 'USD'
  )
  const [date, setDate] = useState(today)
  const [value, setValue] = useState('')
  const amountField = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState('')
  const cents = parseCents(value)
  const invalid = Boolean(value) && !cents
  const create = useCreateEntry()
  const submitting = useRef(false)
  const ready = !create.isPending && isAllDayDate(date) && !!cents

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !create.isPending) close()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          amountField.current?.focus()
        }}
      >
        <DialogTitle>Add entry</DialogTitle>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault()
            // Rapid Enter presses can precede the React Query pending render.
            if (submitting.current || !ready || !cents) return
            submitting.current = true
            create.mutate(
              { kind, currency, date, amountCents: cents, note: note.trim() },
              {
                onSuccess: (entry) => close(entry),
                onError: () => {
                  submitting.current = false
                }
              }
            )
          }}
        >
          <SegmentedControl
            aria-label="Entry type"
            value={kind}
            onValueChange={setKind}
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' }
            ]}
          />
          <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-x-6 gap-y-1">
            <Label htmlFor="entry-amount">Amount</Label>
            <Label htmlFor="entry-currency">Currency</Label>
            <Input
              id="entry-amount"
              ref={amountField}
              inputMode="decimal"
              autoComplete="off"
              required
              value={value}
              placeholder="0.00"
              className="text-lead tabular"
              aria-invalid={invalid}
              aria-describedby={invalid ? 'entry-error' : undefined}
              onChange={(event) => setValue(event.target.value)}
            />
            <CurrencySelect value={currency} onChange={setCurrency} />
            {invalid && (
              <p role="alert" id="entry-error" className="col-span-2 text-meta text-signal">
                Enter a positive amount with up to two decimal places.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="entry-date">Date</Label>
            <Input
              type="date"
              id="entry-date"
              value={date}
              required
              max="9999-12-31"
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="entry-note">Note (optional)</Label>
            <Input
              id="entry-note"
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" disabled={create.isPending} onClick={() => close()}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready}>
              Add entry
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
