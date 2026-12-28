import { parseMoney, refundOrderDTO, toDecimalText, type AdminOrderDTO, type RefundOrderDTO } from '@webshop/shared'
import { useForm } from '../../../hooks/useForm.ts'
import { useMoney } from '../../../lib/format.ts'
import { placeError } from '../../../lib/serverErrors.ts'
import { openWithdrawal } from '../../../lib/withdrawal.ts'
import { Button, ErrorNote } from '../../../ui/controls.tsx'
import { CloseButton, Dialog, DialogActions } from '../../../ui/Dialog.tsx'
import { Checkbox, TextField } from '../../../ui/fields.tsx'
import { moneyText } from '../../lib/textSchemas.ts'
import { remainingOf } from '../lib/refundable.ts'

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
  const typed = parseMoney(form.values.amount, currency)
  return (
    <Dialog title="Refund" isBusy={form.isBusy} onClose={onClose}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <p className="text-sm">The money goes back the way it was paid. This cannot be undone.</p>
        <TextField {...form.field('amount')} label={`Amount in ${currency.toUpperCase()}`} inputMode="decimal" autoComplete="off" hint={`At most ${money(remaining)}.`} />
        <TextField {...form.field('reason')} label="Reason" autoComplete="off" hint="Only admins see it." />
        {order.isRestocked
          ? <p className="text-sm text-muted">The items of this order are back in stock already.</p>
          // The server refuses it too: with all items back in stock, the rest of the order could never be shipped.
          : openWithdrawal(order)?.productIds ? <p className="text-sm">The customer withdrew from a part of this order, so not all items go back into stock. Add them under Products.</p>
          : <Checkbox {...form.field('restock')} label={`Put all items of this order back into stock${order.status === 'paid' ? '. It cannot be shipped then' : ''}`} />}
        <ErrorNote>{form.error}</ErrorNote>
        <DialogActions>
          <CloseButton />
          <Button type="submit" look="primary" isBusy={form.isBusy}>{typed ? `Refund ${money(typed)}` : 'Refund'}</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
