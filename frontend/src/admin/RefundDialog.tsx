import { parseMoney, refundOrderDTO, toDecimalText, type AdminOrderDTO, type RefundOrderDTO } from '@webshop/shared'
import { useMoney } from '../lib/format.ts'
import { placeError } from '../lib/placeError.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { Dialog, DialogActions } from '../ui/Dialog.tsx'
import { Checkbox, TextField } from '../ui/fields.tsx'
import { remainingOf } from './refundable.ts'
import { moneyText } from './textSchemas.ts'

export function RefundDialog({ order, onRefund, onClose }: {
  order: AdminOrderDTO
  onRefund: (input: Omit<RefundOrderDTO, 'refundId'>) => Promise<unknown>
  onClose: () => void
}) {
  const { currency } = order
  const remaining = remainingOf(order)
  const money = useMoney(currency)
  const { amount, reason, restock } = refundOrderDTO.shape
  const schema = refundOrderDTO.pick({}).extend({
    amount: moneyText(currency).pipe(amount.max(remaining, `At most ${money(remaining)}.`)), reason, restock,
  })
  const form = useForm(schema, { amount: toDecimalText(remaining, currency), reason: '', restock: false },
    (input) => onRefund(input).catch(placeError({ 'refund.too_high': 'amount' })))
  const close = () => { if (!form.isBusy) onClose() }
  const typed = parseMoney(form.values.amount, currency)
  return (
    <Dialog title="Refund" onClose={close}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <p className="text-sm">The money goes back the way it was paid. This cannot be undone.</p>
        <TextField {...form.field('amount')} label={`Amount in ${currency.toUpperCase()}`} inputMode="decimal" autoComplete="off" hint={`At most ${money(remaining)}.`} />
        <TextField {...form.field('reason')} label="Reason" autoComplete="off" hint="Only admins see it." />
        {order.isRestocked
          ? <p className="text-sm text-muted">The items of this order are back in stock already.</p>
          : <Checkbox {...form.field('restock')} label={`Put all items of this order back into stock${order.status === 'paid' ? '. It cannot be shipped then' : ''}`} />}
        <ErrorNote>{form.error}</ErrorNote>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" look="primary" isBusy={form.isBusy}>{typed ? `Refund ${money(typed)}` : 'Refund'}</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
