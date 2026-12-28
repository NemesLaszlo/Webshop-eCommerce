import type { OrderDTO } from '@webshop/shared'
import { MapPin, ShoppingBag } from 'lucide-react'
import { paidWithText } from '../../lib/paidWith.ts'
import { OrderLines } from '../../ui/OrderLines.tsx'
import { OrderPolicies } from '../../ui/OrderPolicies.tsx'
import { PageHeading, Section } from '../../ui/page.tsx'
import { Address, Totals } from '../../ui/shopParts.tsx'
import { StatusBadge } from '../../ui/toned.tsx'
import { isPayable } from '../hooks/useOrder.ts'
import { OrderState } from './OrderState.tsx'
import { OrderSteps } from './OrderSteps.tsx'
import { OrderWithdrawal } from './OrderWithdrawal.tsx'

export function OrderDetails({ order }: { order: OrderDTO }) {
  // To pay comes before everything else, on every screen, so that the focus and a screen reader get there in the same order.
  const paysFirst = isPayable(order)
  return (
    <div className="mt-2">
      <PageHeading title={`Order ${order.number}`}><StatusBadge status={order.status} /></PageHeading>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-6">
        {!paysFirst && <div className="lg:col-span-2"><OrderSteps order={order} /></div>}
        <div className="min-w-0 space-y-4 lg:space-y-6">
          {/* It stays the same one when the order is paid, because it takes care of the focus. */}
          <OrderState order={order} />
          {paysFirst && <OrderSteps order={order} />}
          <OrderWithdrawal order={order} />
          <Section title="Shipping address" icon={MapPin}><Address address={order.shippingAddress} /></Section>
        </div>
        <Section title="Items" icon={ShoppingBag}>
          <OrderLines lines={order.lines} currency={order.currency} />
          <div className="mt-4 border-t border-line pt-4">
            <Totals totals={order.totals} taxPercent={order.taxPercent} moneyBack={order.moneyBack} currency={order.currency} />
            {order.paidWith && (
              <dl className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-sm"><dt>Paid with</dt><dd className="[overflow-wrap:anywhere]">{paidWithText(order.paidWith)}</dd></dl>
            )}
            <div className="mt-1.5"><OrderPolicies policies={order.policies} /></div>
          </div>
        </Section>
      </div>
    </div>
  )
}
