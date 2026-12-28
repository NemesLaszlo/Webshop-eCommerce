import { takesWithdrawal, type OrderDTO } from '@webshop/shared'
import { FileX } from 'lucide-react'
import { formatDateTime } from '../../lib/format.ts'
import { openWithdrawal, withdrawnLines } from '../../lib/withdrawal.ts'
import { ButtonLink } from '../../ui/controls.tsx'
import { Section } from '../../ui/page.tsx'

/** What the customer stated about this order, and the way to withdraw from it. Nothing when there is neither. */
export function OrderWithdrawal({ order }: { order: OrderDTO }) {
  const isPossible = takesWithdrawal(order)
  if (!isPossible && !order.withdrawal) return null
  return (
    <Section title="Withdrawal" icon={FileX} className="space-y-4 text-sm">
      <StatementText order={order} />
      {isPossible && openWithdrawal(order) && <p>You can still withdraw from the other items too:</p>}
      {/* The words of Article 11a of Directive 2011/83/EU. */}
      {isPossible && <ButtonLink to={`/withdraw?order=${order.id}`}>Withdraw from contract here</ButtonLink>}
    </Section>
  )
}

/** What the customer withdrew from, and what became of it. The last statement names all items of the ones before that it added to. */
export function StatementText({ order: { lines, withdrawal } }: { order: OrderDTO }) {
  if (!withdrawal) return null
  const { statedAt, email, productIds, closedAt } = withdrawal
  const items = withdrawnLines(lines, productIds)
  return (
    <div className="space-y-2 [overflow-wrap:anywhere]">
      <p>
        {/* Not "you withdrew on": some of the items can be from an earlier day. */}
        You withdrew from {items ? 'a part of this order' : 'this order'}. Your latest statement arrived on {formatDateTime(statedAt)}.{' '}
        {closedAt ? `The shop closed this request on ${formatDateTime(closedAt)}.` : `The confirmation went to ${email}.`}
      </p>
      {items && <ul className="list-disc space-y-1 pl-5">{items.map(({ productId, name, quantity }) => <li key={productId}>{quantity} × {name}</li>)}</ul>}
    </div>
  )
}
