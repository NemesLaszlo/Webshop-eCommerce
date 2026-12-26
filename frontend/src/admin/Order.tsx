import type { AdminOrderDTO, CancelReason } from '@webshop/shared'
import { CalendarDays, Gavel, History, MapPin, ShoppingBag, User } from 'lucide-react'
import { countryName, formatDate, formatDateTime, formatTime } from '../lib/format.ts'
import { Notice, TextLink } from '../ui/controls.tsx'
import { PageHeading, Section } from '../ui/page.tsx'
import { Address } from '../ui/shopParts.tsx'
import { StatusBadge } from '../ui/toned.tsx'
import { AdminOrderLines } from './AdminOrderLines.tsx'
import { DetailRow } from './DetailRow.tsx'
import { OrderActions } from './OrderActions.tsx'
import { OrderHistory } from './OrderHistory.tsx'
import { OrderPayment } from './OrderPayment.tsx'
import { OrderWithdrawal } from './OrderWithdrawal.tsx'

const CANCEL_REASON_NAMES: Record<CancelReason, string> = {
  customer: 'The customer canceled it', expired: 'It was not paid in time', newCheckout: 'The customer started another checkout', shop: 'The shop or Stripe canceled it',
}

export function Order({ order }: { order: AdminOrderDTO }) {
  return (
    <>
      <PageHeading title={`Order ${order.number}`}><StatusBadge status={order.status} /></PageHeading>
      {order.isDisputed && (
        <Notice look={{ tone: 'red', icon: Gavel }} className="mb-4">
          <p className="font-semibold">The customer disputes this payment</p>
          <p className="mt-1">Their bank wants the money back. Answer the dispute in the Stripe Dashboard in time.{order.status === 'paid' && ' Do not send the goods before that.'}</p>
        </Notice>
      )}
      <OrderWithdrawal order={order} />
      <OrderActions order={order} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr]">
        <div className="grid min-w-0 gap-4">
          <Section title="Items" icon={ShoppingBag}><AdminOrderLines order={order} /></Section>
          <OrderPayment order={order} />
        </div>
        <div className="grid min-w-0 gap-4 lg:row-span-2">
          <Section title="Customer" icon={User}>
            {order.personalDataRemovedAt ? <p className="text-sm">Personal data removed on {formatDate(order.personalDataRemovedAt)}</p> : (
              <p className="text-sm [overflow-wrap:anywhere]">
                <TextLink to={`/admin/users?${new URLSearchParams({ search: order.customer.email }).toString()}`}>{order.customer.name}</TextLink>
                <span className="mt-1 block">{order.customer.email}</span>
              </p>
            )}
          </Section>
          <Section title="Ship to" icon={MapPin}>
            {order.personalDataRemovedAt ? <p className="text-sm">{countryName(order.shippingAddress.country)}</p> : <Address address={order.shippingAddress} />}
          </Section>
          <Section title="Dates" icon={CalendarDays}><Dates order={order} /></Section>
        </div>
        <Section title="History" icon={History}><OrderHistory events={order.events} /></Section>
      </div>
    </>
  )
}

function Dates({ order }: { order: AdminOrderDTO }) {
  const { shipment } = order
  const dates = [
    ['Ordered', formatDateTime(order.createdAt)],
    ['Reserved until', order.reservedUntil && formatTime(order.reservedUntil)],
    ['Paid', order.paidAt && formatDateTime(order.paidAt)],
    ['Shipped', shipment && formatDateTime(shipment.shippedAt)],
    ['Carrier', shipment?.carrier],
    ['Tracking number', shipment?.trackingNumber],
    ['Delivered', order.deliveredAt && formatDateTime(order.deliveredAt)],
    ['Canceled', order.cancelledAt && formatDateTime(order.cancelledAt)],
    ['Reason', order.cancelReason && CANCEL_REASON_NAMES[order.cancelReason]],
  ] as const
  return (
    <dl className="space-y-1.5 text-sm">
      {dates.map(([name, value]) => value && <DetailRow key={name} name={name}>{value}</DetailRow>)}
    </dl>
  )
}
