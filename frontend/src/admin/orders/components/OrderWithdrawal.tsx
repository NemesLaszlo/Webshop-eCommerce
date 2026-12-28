import { useQueryClient } from '@tanstack/react-query'
import { api, WITHDRAWAL_PAYBACK_DAYS, type AdminOrderDTO, type AdminWithdrawalDTO } from '@webshop/shared'
import { FileX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { call } from '../../../api/client.ts'
import { keepAnswer, read, useRefresh } from '../../../api/queries.ts'
import { formatDate, formatDateTime } from '../../../lib/format.ts'
import { isDayOver, isReplaced, withdrawnLines } from '../../../lib/withdrawal.ts'
import { ConfirmDialog } from '../../../ui/ConfirmDialog.tsx'
import { Button, ErrorNote, Note, Notice } from '../../../ui/controls.tsx'
import { useIsTestAmongReal } from '../lib/testOrder.ts'

/** What the customer stated, until when somebody has to decide, and the statements that were closed before. */
export function OrderWithdrawal({ order }: { order: AdminOrderDTO }) {
  const client = useQueryClient()
  const refresh = useRefresh()
  /** The statement that the dialog asks about. A newer one is another one, which nobody has read here yet. */
  const [closing, setClosing] = useState<string>()
  const [result, setResult] = useState<'closed' | 'newer'>()
  const resultPlace = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The button is gone with its notice. By now the dialog is too, which would not let the focus out.
    if (result) resultPlace.current?.focus()
  }, [result])

  const withdrawals = order.withdrawals ?? []
  const open = withdrawals.find(({ closedAt }) => closedAt === null)
  const earlier = withdrawals.filter(({ closedAt }) => closedAt !== null).reverse()
  const ask = ({ statedAt }: AdminWithdrawalDTO) => {
    setResult(undefined)
    setClosing(statedAt)
  }
  const close = async (statedAt: string) => {
    const params = { id: order.id }
    const changed = await call(api.admin.closeWithdrawal, { params, body: { statedAt } })
    await keepAnswer(client, read(api.admin.order, { params }).queryKey, changed)
    void refresh(api.admin.orders, api.admin.overview)
    setClosing(undefined)
    // The server closes only the statement that was read here. One that is still open came after it, and may have taken its place.
    setResult(changed.withdrawals.some(({ closedAt }) => closedAt === null) ? 'newer' : 'closed')
  }
  return (
    <div className="mb-4 space-y-3 empty:hidden">
      {result && (
        <div ref={resultPlace} tabIndex={-1} className="outline-none">
          {result === 'closed'
            ? <Note isSuccess>The request is closed.{order.isToBeShipped && ' The order waits to be shipped again.'}</Note>
            : <ErrorNote>The customer has withdrawn again since, and that request is still open. Please read the newer statement below.</ErrorNote>}
        </div>
      )}
      {open && <OpenWithdrawal order={order} withdrawal={open} onClose={() => ask(open)} />}
      {earlier.length > 0 && (
        <ul className="space-y-1 text-sm text-muted [overflow-wrap:anywhere]">
          {earlier.map((one) => (
            <li key={one.statedAt}>
              {isReplaced(one)
                ? `The customer withdrew on ${formatDateTime(one.statedAt)} from ${namesOf(order, one)}. A later statement added to it.`
                : `The customer withdrew on ${formatDateTime(one.statedAt)}. The request was closed${one.closedAt ? ` on ${formatDateTime(one.closedAt)}` : ''} by ${one.closedBy}.`}
            </li>
          ))}
        </ul>
      )}
      {closing && (
        <ConfirmDialog title="Close the request?" action="Close the request" onConfirm={() => close(closing)} onClose={() => setClosing(undefined)}>
          <p>Use this when nothing more will be paid back for it. The customer gets no email about it, so write to them. This cannot be undone.</p>
          {hasEarlierStatement(order) && <p>This also ends what the customer withdrew from before in this request.</p>}
          {order.status === 'paid' && !order.isRestocked && order.moneyBack.owed === 0 && <p>After that, the order waits to be shipped again.</p>}
        </ConfirmDialog>
      )}
    </div>
  )
}

const namesOf = ({ lines }: AdminOrderDTO, { productIds }: AdminWithdrawalDTO): string =>
  withdrawnLines(lines, productIds)?.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ') ?? 'the whole order'

/** Whether the customer added items to the statement that is open now. */
function hasEarlierStatement({ withdrawals }: AdminOrderDTO): boolean {
  const before = withdrawals.at(-2)
  return withdrawals.at(-1)?.closedAt === null && before !== undefined && isReplaced(before)
}

/** The same steps as in the table of docs/guide.md, "When a customer withdraws". */
function whatToDo({ shipment, isRestocked }: AdminOrderDTO, isPart: boolean): string {
  if (isPart) {
    return shipment
      ? 'Refund only these items, and add them under Products when they are back. Then close the request, or it stays under "Needs attention".'
      : 'Refund only these items, and add them under Products. Then close the request, so that the rest can be shipped.'
  }
  if (shipment) return 'Refund the order, and put into the stock what came back. If you keep a part of the money, close the request after the refund.'
  return `Refund the whole amount${isRestocked ? '' : ', and tick that all items go back into stock'}.`
}

function OpenWithdrawal({ order, withdrawal, onClose }: { order: AdminOrderDTO; withdrawal: AdminWithdrawalDTO; onClose: () => void }) {
  const { statedAt, isSignedIn, name, email, productIds } = withdrawal
  const { shipment } = order
  const isTest = useIsTestAmongReal(order)
  // No real money was paid for a test order, so no day is to be kept.
  const payBackBy = isTest ? null : order.payBackBy
  const items = withdrawnLines(order.lines, productIds)
  // The days count from the first statement of the request, not from the one that is shown.
  const hasEarlier = hasEarlierStatement(order)
  // Money is left, but none of it can be refunded: only a dispute does that. Who pays another way now, before the bank decides, may lose the money twice.
  const isBlocked = payBackBy !== null && order.refundable === 0
  const isLate = payBackBy !== null && !isBlocked && isDayOver(payBackBy)
  return (
    <Notice look={{ tone: isLate ? 'red' : payBackBy ? 'amber' : 'gray', icon: FileX }}>
      <p className="font-semibold">The customer withdrew from {items ? 'a part of this order' : 'this order'}</p>
      <div className="mt-1 space-y-1.5">
        <p>
          The {hasEarlier ? 'latest ' : ''}statement arrived on {formatDateTime(statedAt)} through {isSignedIn ? 'the account' : 'the form without a sign-in'}.
          {!order.personalDataRemovedAt && ` The confirmation went to ${email}.`}
        </p>
        {!isSignedIn && !order.personalDataRemovedAt && <p>Name in the form: {name}</p>}
        {items && <ul className="list-disc space-y-0.5 pl-5">{items.map((line) => <li key={line.productId}>{line.quantity} × {line.name}</li>)}</ul>}
        {payBackBy ? (
          <>
            {isBlocked && <p className="font-semibold">The customer&apos;s bank decides first. Pay nothing back until then.</p>}
            {isLate && <p className="font-semibold">The day to pay back is over.</p>}
            <p>
              <strong className="font-semibold">Pay back by {formatDate(payBackBy)}</strong>, {WITHDRAWAL_PAYBACK_DAYS} days after the {hasEarlier ? 'first ' : ''}statement{hasEarlier && ' of this request'}. The shop does not check whether the
              right of withdrawal applies, or whether {hasEarlier ? 'each statement' : 'the statement'} came in time.
            </p>
            {!isBlocked && (
              <>
                {shipment && <p>You may wait until the goods are back or the customer shows that they sent them.</p>}
                <p>{whatToDo(order, items !== null)}</p>
              </>
            )}
            <p>If the customer has no right to withdraw, close the request and write to them.</p>
          </>
        ) : <p>{isTest ? 'This is a test order, so there is nothing to pay back.' : 'Nothing is left to pay back. A refund that is still on its way counts as paid.'}</p>}
      </div>
      {order.payBackBy && <Button className="mt-3" onClick={onClose}>Close the request</Button>}
    </Notice>
  )
}
