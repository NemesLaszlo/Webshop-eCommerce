import { formatMoney, type AdminOrderSummaryDTO } from '@webshop/shared'
import { FileX, Gavel } from 'lucide-react'
import { Link } from 'react-router'
import { formatDate, formatDateTime } from '../../../lib/format.ts'
import { Badge, StatusBadge } from '../../../ui/toned.tsx'
import { CELL, ROW, ROW_LINK } from '../../components/tableStyles.ts'
import { TEST_LOOK, useIsTestAmongReal } from '../lib/testOrder.ts'

export function OrderRow({ order }: { order: AdminOrderSummaryDTO }) {
  const isTest = useIsTestAmongReal(order)
  return (
    <tr role="row" className={ROW}>
      <td role="cell" className={CELL}>
        <Link to={`/admin/orders/${order.id}`} className={`${ROW_LINK} whitespace-nowrap tabular-nums`}><span className="md:sr-only">Order </span>{order.number}</Link>
      </td>
      <td role="cell" className={`${CELL} [overflow-wrap:anywhere] max-md:col-span-2 max-md:row-start-2`}>
        {order.personalDataRemovedAt ? <span className="text-muted">Personal data removed on {formatDate(order.personalDataRemovedAt)}</span> : (
          <>
            <span className="font-medium">{order.customerName}</span>
            <span className="block text-muted">{order.customerEmail}</span>
          </>
        )}
      </td>
      <td role="cell" className={`${CELL} whitespace-nowrap text-muted max-md:row-start-3`}>{formatDateTime(order.createdAt)}</td>
      <td role="cell" className={`${CELL} max-md:text-right`}>
        <StatusBadge status={order.status} />
        {isTest && <span className="mt-1 block"><Badge look={TEST_LOOK}>Test</Badge></span>}
        {order.isDisputed && <span className="mt-1 block"><Badge look={{ tone: 'red', icon: Gavel }}>Disputed</Badge></span>}
        {order.hasWithdrawalToPayBack && <span className="mt-1 block"><Badge look={{ tone: 'amber', icon: FileX }}>Withdrawn</Badge></span>}
      </td>
      <td role="cell" className={`${CELL} text-right font-medium tabular-nums max-md:row-start-3`}>{formatMoney(order.total, order.currency)}</td>
    </tr>
  )
}
