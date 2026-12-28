import { formatMoney, type OrderDTO } from '@webshop/shared'

/** What the customer has to know about money that went back: by a refund, another way or through their bank, and what they still wait for. */
export function moneyBackTexts({ status, totals: { total }, currency, moneyBack }: Pick<OrderDTO, 'status' | 'totals' | 'currency' | 'moneyBack'>): string[] {
  // The version before does not send all of them. It can still answer while the shop is being updated.
  const { paid, paidOutside = 0, pending, owed, reversed = 0, isWaitingForBank = false } = moneyBack
  const money = (amount: number) => formatMoney(amount, currency)
  const isAllReversed = reversed === total
  const texts: string[] = []
  if (status === 'cancelled') {
    // Money goes back only when a payment arrived after the end.
    if (![paid, pending, owed, reversed].some((amount) => amount > 0)) return ['We did not receive any money for it.']
    if (isAllReversed) return ['Your payment came after that. Your bank took it back.']
    texts.push('Your payment came after that.')
  }
  if (reversed > 0) texts.push(isAllReversed ? 'Your bank took the payment back.' : `Your bank took back ${money(reversed)} of this payment.`)
  if (paid > paidOutside) texts.push(`We paid back ${money(paid - paidOutside)}. Your bank may need 5 to 10 business days until you see it.`)
  if (paidOutside > 0) texts.push(`${money(paidOutside)} goes back to you another way, not through your payment.`)
  if (pending > 0) texts.push(`A refund of ${money(pending)} is on its way. We send you an email when it is paid back.`)
  if (owed > 0) {
    texts.push(isWaitingForBank
      ? 'Your bank is looking at this payment. What we owe you waits for its decision.'
      : `A refund did not work, so we still owe you ${money(owed)} and have to send it again. You do not have to do anything.`)
  }
  return texts
}
