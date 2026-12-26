import type { OrderEventDTO } from '@webshop/shared'
import { EVENT_NAMES, formatDateTime } from '../lib/format.ts'

/** What happened to an order, the newest first. */
export function OrderHistory({ events }: { events: OrderEventDTO[] }) {
  return (
    <ol className="divide-y divide-line text-sm">
      {events.toReversed().map((event, i) => (
        <li key={events.length - i} className="py-2.5 first:pt-0 last:pb-0">
          <div className="flex flex-wrap justify-between gap-x-4">
            <p className="font-medium">{EVENT_NAMES[event.type]}</p>
            <p className="text-muted">{formatDateTime(event.at)}{event.by && `, ${event.by}`}</p>
          </div>
          {event.note && <p className="mt-0.5 [overflow-wrap:anywhere]">{event.note}</p>}
        </li>
      ))}
    </ol>
  )
}
