import type { AdminOrderDTO, CancelReason } from '@webshop/shared'
import { countryName, formatDateTime, formatTime } from '../lib/format.ts'
import { TextLink } from '../ui/controls.tsx'
import { PageHeading } from '../ui/page.tsx'
import { StatusBadge } from '../ui/shopParts.tsx'
import { OrderActions } from './OrderActions.tsx'
import { OrderHistory } from './OrderHistory.tsx'
import { OrderLines } from './OrderLines.tsx'
import { OrderPayment } from './OrderPayment.tsx'
import { Section } from './Section.tsx'

const CANCEL_REASON_NAMES: Record<CancelReason, string> = {
  customer: 'The customer cancelled it', expired: 'It was not paid in time', newCheckout: 'The customer started another checkout', shop: 'The shop or Stripe cancelled it',
}

export function Order({ order }: { order: AdminOrderDTO }) {
  return (
    <>
      <PageHeading title={`Order ${order.number}`}><StatusBadge status={order.status} /></PageHeading>
      {order.isDisputed && (
        <div className="mb-4 rounded-md border border-danger px-4 py-3 text-sm">
          <p className="font-semibold text-danger">The customer disputes this payment</p>
          <p className="mt-1">Their bank wants the money back. Answer the dispute in the Stripe Dashboard in time.{order.status === 'paid' && ' Do not send the goods before that.'}</p>
        </div>
      )}
      <OrderActions order={order} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr]">
        <div className="grid min-w-0 gap-4">
          <Section title="Items"><OrderLines order={order} /></Section>
          <OrderPayment order={order} />
        </div>
        <div className="grid min-w-0 gap-4 lg:row-span-2">
          <Section title="Customer">
            <p className="text-sm [overflow-wrap:anywhere]">
              <TextLink to={`/admin/users?${new URLSearchParams({ search: order.customer.email }).toString()}`}>{order.customer.name}</TextLink>
              <span className="mt-1 block">{order.customer.email}</span>
            </p>
          </Section>
          <Section title="Ship to"><Address address={order.shippingAddress} /></Section>
          <Section title="Dates"><Dates order={order} /></Section>
        </div>
        <Section title="History"><OrderHistory events={order.events} /></Section>
      </div>
    </>
  )
}

function Address({ address }: { address: AdminOrderDTO['shippingAddress'] }) {
  const lines = [address.name, address.line1, address.line2, `${address.postalCode} ${address.city}`, address.state, countryName(address.country)]
  return <address className="text-sm not-italic [overflow-wrap:anywhere]">{lines.filter(Boolean).map((line, i) => <span key={i} className="block">{line}</span>)}</address>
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
    ['Cancelled', order.cancelledAt && formatDateTime(order.cancelledAt)],
    ['Reason', order.cancelReason && CANCEL_REASON_NAMES[order.cancelReason]],
  ] as const
  return (
    <dl className="space-y-1.5 text-sm">
      {dates.map(([name, value]) => value && (
        <div key={name} className="flex flex-wrap justify-between gap-x-4"><dt className="text-muted">{name}</dt><dd className="[overflow-wrap:anywhere]">{value}</dd></div>
      ))}
    </dl>
  )
}
