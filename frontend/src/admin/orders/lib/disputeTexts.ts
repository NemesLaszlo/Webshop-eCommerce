import { formatMoney, type DisputeDTO } from '@webshop/shared'
import { formatDateTime } from '../../../lib/format.ts'

/** What an open dispute is about, in its own currency, which can be another one than that of the order. */
export const disputedAmount = ({ amount, currency }: DisputeDTO): string => (amount !== null && currency ? formatMoney(amount, currency) : 'the money')

/** Whether somebody has to answer an open dispute, and until when. */
export function answerText({ amount, dueBy }: DisputeDTO, now = Date.now()): string {
  // The version before stored nothing about it but that it is open.
  if (amount === null) return 'Look in the Stripe Dashboard whether you have to answer.'
  if (dueBy === null) return 'There is nothing to answer now.'
  if (Date.parse(dueBy) < now) return 'You cannot answer any more.'
  return `Answer in the Stripe Dashboard by ${formatDateTime(dueBy)}.`
}
