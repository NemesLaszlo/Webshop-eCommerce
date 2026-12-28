import { useQueryClient } from '@tanstack/react-query'
import { api, type AdminOrderDTO, type RefundOrderDTO, type RefundStatus, type SettleRefundDTO, type ShipOrderDTO } from '@webshop/shared'
import { HandCoins, PackageCheck, Truck, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ApiError, call, hasCode } from '../../../api/client.ts'
import { keepAnswer, read, useRefresh } from '../../../api/queries.ts'
import { useSentIds } from '../../../hooks/useSentIds.ts'
import { useMoney } from '../../../lib/format.ts'
import { ConfirmDialog } from '../../../ui/ConfirmDialog.tsx'
import { Button, ErrorNote, Note } from '../../../ui/controls.tsx'
import { BUTTON_ICON } from '../../../ui/styles.ts'
import { canRefund, canSettle, settledText } from '../lib/refundable.ts'
import { useIsTestAmongReal } from '../lib/testOrder.ts'
import { RefundDialog } from './RefundDialog.tsx'
import { SettleDialog } from './SettleDialog.tsx'
import { ShipDialog } from './ShipDialog.tsx'

/** What to say about a refund depends on its status, which can change while the page is open. */
type Result = { text: string; isError?: boolean } | { refundId: string }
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
  const money = useMoney(order.currency)
  const isTest = useIsTestAmongReal(order)
  // The server refuses both for a test order: no real money was paid.
  const [hasRefund, hasSettle] = [!isTest && canRefund(order), !isTest && canSettle(order)]
  const [open, setOpen] = useState<'ship' | 'deliver' | 'refund' | 'settle'>()
  const [result, setResult] = useState<Result>()
  const resultPlace = useRef<HTMLDivElement>(null)
  const sentRefunds = useSentIds()

  useEffect(() => {
    // The button that opened the dialog may be gone. By now the dialog is too, which would not let the focus out.
    if (result) resultPlace.current?.focus()
  }, [result])

  const params = { id: order.id }
  const show = async (changed: AdminOrderDTO, next: Result) => {
    await keepAnswer(client, read(api.admin.order, { params }).queryKey, changed)
    void refresh(api.admin.orders, api.admin.overview, api.admin.products, api.admin.product, api.catalog.products, api.catalog.product)
    close(next)
  }
  const close = (next: Result) => {
    setOpen(undefined)
    setResult(next)
  }
  /** Somebody else was faster. The page shows what the order is now. */
  const failed = (error: unknown): never => {
    if (hasCode(error, 'order.wrong_status', 'refund.too_high', 'refund.disputed')) void refresh(api.admin.order, api.admin.orders, api.admin.overview)
    throw error
  }

  const ship = async (body: ShipOrderDTO) =>
    show(await call(api.admin.shipOrder, { params, body }).catch(failed), { text: 'The order is shipped, and the customer gets an email.' })
  const deliver = async () => show(await call(api.admin.deliverOrder, { params }).catch(failed), { text: 'The order is delivered.' })

  /** For a refund and for a payback without Stripe. */
  const payBack = async (refundId: string, request: Promise<AdminOrderDTO>, resultOf: (changed: AdminOrderDTO) => Result) => {
    try {
      const changed = await request
      await show(changed, resultOf(changed))
    } catch (error) {
      if (hasCode(error, 'offline')) {
        // Perhaps only the answer was lost.
        const latest = await call(api.admin.order, { params }).catch(() => null)
        if (latest?.refunds.some(({ id }) => id === refundId)) return show(latest, resultOf(latest))
        throw error
      }
      // The order is not any more what the dialog was opened for. Why is to be read on the page.
      if (error instanceof ApiError && hasCode(error, 'order.wrong_status', 'refund.disputed')) close({ text: error.message, isError: true })
      failed(error)
    }
  }
  const refund = (input: Omit<RefundOrderDTO, 'refundId'>) => {
    const refundId = sentRefunds.idOf([input.amount, input.reason, input.restock])
    return payBack(refundId, call(api.admin.refundOrder, { params, body: { refundId, ...input } }), () => ({ refundId }))
  }
  const settle = (input: Omit<SettleRefundDTO, 'refundId'>) => {
    const refundId = sentRefunds.idOf(['outside', input.amount, input.reason])
    return payBack(refundId, call(api.admin.settleRefund, { params, body: { refundId, ...input } }), (changed) => ({ text: settledText(order, changed, money(input.amount)) }))
  }
  const openPayback = (dialog: 'refund' | 'settle') => {
    // The refunds that arrived are done. The same amount for the same reason is a second refund from now on.
    for (const { id } of order.refunds) sentRefunds.forget(id)
    setOpen(dialog)
  }

  const shown: { text: string; isError?: boolean } | undefined = result && 'refundId' in result
    ? (order.personalDataRemovedAt ? RESULTS_WITHOUT_EMAIL : REFUND_RESULTS)[order.refunds.find(({ id }) => id === result.refundId)?.status ?? 'pending'] : result
  return (
    <>
      <div ref={resultPlace} tabIndex={-1} className="outline-none">
        {shown && <div className="mb-4">{shown.isError ? <ErrorNote>{shown.text}</ErrorNote> : <Note isSuccess>{shown.text}</Note>}</div>}
      </div>
      {(order.isToBeShipped || order.status === 'shipped' || hasRefund || hasSettle) && (
        <div className="mb-6 flex flex-wrap gap-2">
          {/* During a dispute and for a test order, a notice above says not to ship it. */}
          {order.isToBeShipped && <Button look={order.isDisputed || isTest ? 'plain' : 'primary'} onClick={() => setOpen('ship')}><Truck size={BUTTON_ICON} aria-hidden />Mark as shipped</Button>}
          {order.status === 'shipped' && <Button look="primary" onClick={() => setOpen('deliver')}><PackageCheck size={BUTTON_ICON} aria-hidden />Mark as delivered</Button>}
          {hasRefund && <Button onClick={() => openPayback('refund')}><Undo2 size={BUTTON_ICON} aria-hidden />Refund</Button>}
          {hasSettle && <Button onClick={() => openPayback('settle')}><HandCoins size={BUTTON_ICON} aria-hidden />Paid back another way</Button>}
        </div>
      )}
      {open === 'ship' && <ShipDialog onShip={ship} onClose={() => setOpen(undefined)} />}
      {open === 'deliver' && (
        <ConfirmDialog title="Mark as delivered?" action="Mark as delivered" onConfirm={deliver} onClose={() => setOpen(undefined)}>
          <p>The customer sees that the parcel has arrived. This cannot be undone.</p>
        </ConfirmDialog>
      )}
      {open === 'refund' && <RefundDialog order={order} onRefund={refund} onClose={() => setOpen(undefined)} />}
      {open === 'settle' && <SettleDialog order={order} onSettle={settle} onClose={() => setOpen(undefined)} />}
    </>
  )
}
