import { useQueryClient } from '@tanstack/react-query'
import { api, type AdminOrderDTO, type RefundOrderDTO, type RefundStatus, type ShipOrderDTO } from '@webshop/shared'
import { PackageCheck, Truck, Undo2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { call, hasCode } from '../api/client.ts'
import { keepAnswer, read, useRefresh } from '../api/queries.ts'
import { useSentIds } from '../lib/useSentIds.ts'
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx'
import { Button, ErrorNote, Note } from '../ui/controls.tsx'
import { BUTTON_ICON } from '../ui/styles.ts'
import { canRefund } from './refundable.ts'
import { RefundDialog } from './RefundDialog.tsx'
import { ShipDialog } from './ShipDialog.tsx'

/** What to say about a refund depends on its status, which can change while the page is open. */
type Result = { text: string } | { refundId: string }
const REFUND_RESULTS: Record<RefundStatus, { text: string; isError?: boolean }> = {
  pending: { text: 'The refund is on its way. The customer gets an email when it is paid back.' },
  succeeded: { text: 'The money is paid back, and the customer gets an email.' },
  failed: { text: 'The refund failed. The reason is in the history below.', isError: true },
}
/** After the personal data of an old order was removed, there is no address to write to. */
const RESULTS_WITHOUT_EMAIL: typeof REFUND_RESULTS = {
  pending: { text: 'The refund is on its way.' }, succeeded: { text: 'The money is paid back.' }, failed: REFUND_RESULTS.failed,
}

/** What can be done with an order in its status, and what came of it. */
export function OrderActions({ order }: { order: AdminOrderDTO }) {
  const client = useQueryClient()
  const refresh = useRefresh()
  const [open, setOpen] = useState<'ship' | 'deliver' | 'refund'>()
  const [result, setResult] = useState<Result>()
  const resultPlace = useRef<HTMLDivElement>(null)
  const sentRefunds = useSentIds()

  const params = { id: order.id }
  const show = async (changed: AdminOrderDTO, next: Result) => {
    await keepAnswer(client, read(api.admin.order, { params }).queryKey, changed)
    void refresh(api.admin.orders, api.admin.overview, api.admin.products, api.admin.product, api.catalog.products, api.catalog.product)
    setOpen(undefined)
    setResult(next)
    // The button that opened the dialog may be gone.
    requestAnimationFrame(() => resultPlace.current?.focus())
  }
  /** Somebody else was faster. The page shows what the order is now. */
  const failed = (error: unknown): never => {
    if (hasCode(error, 'order.wrong_status', 'refund.too_high')) void refresh(api.admin.order, api.admin.orders)
    throw error
  }

  const ship = async (body: ShipOrderDTO) =>
    show(await call(api.admin.shipOrder, { params, body }).catch(failed), { text: 'The order is shipped, and the customer gets an email.' })
  const deliver = async () => show(await call(api.admin.deliverOrder, { params }).catch(failed), { text: 'The order is delivered.' })

  const refund = async (input: Omit<RefundOrderDTO, 'refundId'>) => {
    const refundId = sentRefunds.idOf([input.amount, input.reason, input.restock])
    const changed = await call(api.admin.refundOrder, { params, body: { refundId, ...input } }).catch(async (error: unknown) => {
      if (!hasCode(error, 'offline')) return failed(error)
      // Perhaps only the answer was lost.
      const latest = await call(api.admin.order, { params }).catch(() => null)
      if (latest?.refunds.some(({ id }) => id === refundId)) return latest
      throw error
    })
    return show(changed, { refundId })
  }
  const openRefund = () => {
    // The refunds that arrived are done. The same amount for the same reason is a second refund from now on.
    for (const { id } of order.refunds) sentRefunds.forget(id)
    setOpen('refund')
  }

  const shown: { text: string; isError?: boolean } | undefined = result && 'refundId' in result
    ? (order.personalDataRemovedAt ? RESULTS_WITHOUT_EMAIL : REFUND_RESULTS)[order.refunds.find(({ id }) => id === result.refundId)?.status ?? 'pending'] : result
  return (
    <>
      <div ref={resultPlace} tabIndex={-1} className="outline-none">
        {shown && <div className="mb-4">{shown.isError ? <ErrorNote>{shown.text}</ErrorNote> : <Note isSuccess>{shown.text}</Note>}</div>}
      </div>
      {(order.isToBeShipped || order.status === 'shipped' || canRefund(order)) && (
        <div className="mb-6 flex flex-wrap gap-2">
          {order.isToBeShipped && <Button look="primary" onClick={() => setOpen('ship')}><Truck size={BUTTON_ICON} aria-hidden />Mark as shipped</Button>}
          {order.status === 'shipped' && <Button look="primary" onClick={() => setOpen('deliver')}><PackageCheck size={BUTTON_ICON} aria-hidden />Mark as delivered</Button>}
          {canRefund(order) && <Button onClick={openRefund}><Undo2 size={BUTTON_ICON} aria-hidden />Refund</Button>}
        </div>
      )}
      {open === 'ship' && <ShipDialog onShip={ship} onClose={() => setOpen(undefined)} />}
      {open === 'deliver' && (
        <ConfirmDialog title="Mark as delivered?" action="Mark as delivered" onConfirm={deliver} onClose={() => setOpen(undefined)}>
          <p>The customer sees that the parcel has arrived. This cannot be undone.</p>
        </ConfirmDialog>
      )}
      {open === 'refund' && <RefundDialog order={order} onRefund={refund} onClose={() => setOpen(undefined)} />}
    </>
  )
}
