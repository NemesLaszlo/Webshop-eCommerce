import { parseMoney, settleRefundDTO, toDecimalText, type AdminOrderDTO, type SettleRefundDTO } from '@webshop/shared'
import { Landmark } from 'lucide-react'
import { useForm } from '../../../hooks/useForm.ts'
import { useMoney } from '../../../lib/format.ts'
import { placeError, reword } from '../../../lib/serverErrors.ts'
import { Button, ErrorNote, Notice } from '../../../ui/controls.tsx'
import { CloseButton, Dialog, DialogActions } from '../../../ui/Dialog.tsx'
import { TextField } from '../../../ui/fields.tsx'
import { moneyText } from '../../lib/textSchemas.ts'

/** Records that owed money goes back without Stripe, such as by bank transfer. */
export function SettleDialog({ order, onSettle, onClose }: {
  order: AdminOrderDTO
  onSettle: (input: Omit<SettleRefundDTO, 'refundId'>) => Promise<unknown>
  onClose: () => void
}) {
  // The version before sends no disputes. It can still answer while the shop is being updated.
  const { currency, disputes = [], moneyBack: { owed } } = order
  const money = useMoney(currency)
  const { amount, reason } = settleRefundDTO.shape
  const schema = settleRefundDTO.pick({}).extend({ amount: moneyText(currency).pipe(amount.max(owed, `At most ${money(owed)}.`)), reason })
  const form = useForm(schema, { amount: toDecimalText(owed, currency), reason: '' }, (input) => onSettle(input)
    .catch(reword({
      'refund.too_high': 'This is more than what is still owed.',
      'payment.unavailable': 'The shop could not check the payment at Stripe, so nothing was recorded. Do not send the money yet. Try again in a minute.',
    }))
    .catch(placeError({ 'refund.too_high': 'amount' })))
  const typed = parseMoney(form.values.amount, currency)
  return (
    <Dialog title="Paid back another way" isBusy={form.isBusy} onClose={onClose}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <div className="space-y-2 text-sm">
          <p><strong className="font-semibold">Record it here first. Send the money only after this worked.</strong> Then the amount is out of the books, and Stripe cannot pay it too.</p>
          <p>The shop itself moves no money here.{!order.personalDataRemovedAt && ' The customer gets an email.'} This cannot be undone.</p>
        </div>
        {disputes.some(({ state }) => state === 'inquiry') && (
          <Notice look={{ tone: 'amber', icon: Landmark }}>
            The bank could still take this payment back later, and the customer would have the money twice. A refund through Stripe is the safe way when it works.
          </Notice>
        )}
        <TextField {...form.field('amount')} label={`Amount in ${currency.toUpperCase()}`} inputMode="decimal" autoComplete="off" hint={`At most ${money(owed)}.`} />
        <TextField {...form.field('reason')} label="Reason" autoComplete="off" hint="Only admins see it. Also say how you pay, such as by bank transfer." />
        <ErrorNote>{form.error}</ErrorNote>
        <DialogActions>
          <CloseButton />
          <Button type="submit" look="primary" isBusy={form.isBusy}>{typed ? `Record ${money(typed)}` : 'Record'}</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
