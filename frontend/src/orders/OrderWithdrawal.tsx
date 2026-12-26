import { takesWithdrawal, type OrderDTO } from '@webshop/shared'
import { FileX } from 'lucide-react'
import { formatDateTime } from '../lib/format.ts'
import { withdrawnLines } from '../lib/withdrawal.ts'
import { ButtonLink } from '../ui/controls.tsx'
import { Section } from '../ui/page.tsx'

/** What the customer stated about this order, and the way to withdraw from it. Nothing when there is neither. */
export function OrderWithdrawal({ order }: { order: OrderDTO }) {
  const isPossible = takesWithdrawal(order)
  if (!isPossible && !order.withdrawal) return null
  return (
    <Section title="Withdrawal" icon={FileX} className="space-y-4 text-sm">
      <StatementText order={order} />
      {/* The words of Article 11a of Directive 2011/83/EU. */}
      {isPossible && <ButtonLink to={`/withdraw?order=${order.id}`}>Withdraw from contract here</ButtonLink>}
    </Section>
  )
}

/** The last statement of the customer, and what became of it. */
export function StatementText({ order: { lines, withdrawal } }: { order: OrderDTO }) {
  if (!withdrawal) return null
  const { statedAt, email, productIds, closedAt } = withdrawal
  const items = withdrawnLines(lines, productIds)
  return (
    <div className="space-y-2 [overflow-wrap:anywhere]">
      <p>
        You withdrew from {items ? 'a part of this order' : 'this order'} on {formatDateTime(statedAt)}.{' '}
        {closedAt ? `The shop closed this request on ${formatDateTime(closedAt)}.` : `The confirmation went to ${email}.`}
      </p>
      {items && <ul className="list-disc space-y-1 pl-5">{items.map(({ productId, name, quantity }) => <li key={productId}>{quantity} × {name}</li>)}</ul>}
    </div>
  )
}
