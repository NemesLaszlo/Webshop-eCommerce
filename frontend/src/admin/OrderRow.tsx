import { formatMoney, type AdminOrderSummaryDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { formatDateTime } from '../lib/format.ts'
import { StatusBadge } from '../ui/shopParts.tsx'
import { CELL, ROW, ROW_LINK } from './tableStyles.ts'

export function OrderRow({ order }: { order: AdminOrderSummaryDTO }) {
  return (
    <tr role="row" className={ROW}>
      <td role="cell" className={CELL}>
        <Link to={`/admin/orders/${order.id}`} className={`${ROW_LINK} whitespace-nowrap tabular-nums`}><span className="md:sr-only">Order </span>{order.number}</Link>
      </td>
      <td role="cell" className={`${CELL} [overflow-wrap:anywhere] max-md:col-span-2 max-md:row-start-2`}>
        {order.customerName}
        <span className="block text-muted">{order.customerEmail}</span>
      </td>
      <td role="cell" className={`${CELL} whitespace-nowrap text-muted max-md:row-start-3`}>{formatDateTime(order.createdAt)}</td>
      <td role="cell" className={`${CELL} max-md:text-right`}>
        <StatusBadge status={order.status} />
        {order.isDisputed && <span className="mt-1 block text-xs font-medium text-danger">Disputed</span>}
      </td>
      <td role="cell" className={`${CELL} text-right tabular-nums max-md:row-start-3 max-md:font-medium`}>{formatMoney(order.total, order.currency)}</td>
    </tr>
  )
}
