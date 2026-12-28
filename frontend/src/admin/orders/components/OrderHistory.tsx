import type { OrderEventDTO, OrderEventType } from '@webshop/shared'
import { CircleAlert, CircleCheck, Clock, Gavel, Landmark } from 'lucide-react'
import { EVENT_NAMES, formatDateTime } from '../../../lib/format.ts'
import { Disc } from '../../../ui/toned.tsx'
import { ORDERED_LOOK, STATUS_LOOKS, type Look } from '../../../ui/tones.ts'

const EVENT_LOOKS: Record<OrderEventType, Look> = {
  created: ORDERED_LOOK, paymentFailed: { tone: 'red', icon: CircleAlert }, paymentProcessing: { tone: 'amber', icon: Landmark },
  paid: STATUS_LOOKS.paid, shipped: STATUS_LOOKS.shipped, delivered: STATUS_LOOKS.delivered, cancelled: STATUS_LOOKS.cancelled,
  refundRequested: { tone: 'amber', icon: Clock }, refundSucceeded: STATUS_LOOKS.refunded, refundFailed: { tone: 'red', icon: CircleAlert },
  disputeOpened: { tone: 'red', icon: Gavel }, disputeClosed: { tone: 'gray', icon: CircleCheck },
}

/** What happened to an order, the newest first. */
export function OrderHistory({ events }: { events: OrderEventDTO[] }) {
  return (
    <ol className="space-y-4 text-sm">
      {events.toReversed().map((event, i) => (
        <li key={events.length - i} className="flex gap-3">
          <Disc look={EVENT_LOOKS[event.type]} size="small" />
          <div className="min-w-0 flex-1 pt-1">
            <div className="flex flex-wrap justify-between gap-x-4">
              <p className="font-medium">{EVENT_NAMES[event.type]}</p>
              <p className="text-muted [overflow-wrap:anywhere]">{formatDateTime(event.at)}{event.by && `, ${event.by}`}</p>
            </div>
            {event.note && <p className="mt-0.5 [overflow-wrap:anywhere]">{event.note}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}
