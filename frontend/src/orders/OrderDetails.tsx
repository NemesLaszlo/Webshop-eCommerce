import type { OrderDTO } from '@webshop/shared'
import { MapPin, ShoppingBag } from 'lucide-react'
import { PageHeading, Section } from '../ui/page.tsx'
import { Address, Totals } from '../ui/shopParts.tsx'
import { StatusBadge } from '../ui/toned.tsx'
import { OrderLines } from './OrderLines.tsx'
import { OrderState } from './OrderState.tsx'
import { OrderSteps } from './OrderSteps.tsx'

export const OrderDetails = ({ order }: { order: OrderDTO }) => (
  <div className="mt-2">
    <PageHeading title={`Order ${order.number}`}><StatusBadge status={order.status} /></PageHeading>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-6">
      <div className="lg:col-span-2"><OrderSteps order={order} /></div>
      <div className="min-w-0 space-y-4 lg:space-y-6">
        <OrderState order={order} />
        <Section title="Shipping address" icon={MapPin}><Address address={order.shippingAddress} /></Section>
      </div>
      <Section title="Items" icon={ShoppingBag}>
        <OrderLines lines={order.lines} currency={order.currency} />
        <div className="mt-4 border-t border-line pt-4">
          <Totals totals={order.totals} taxPercent={order.taxPercent} refunded={order.moneyBack.paid} currency={order.currency} />
        </div>
      </Section>
    </div>
  </div>
)
