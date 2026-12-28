import { useQueryClient } from '@tanstack/react-query'
import { api, withdrawOrderDTO, type OrderDTO, type ProfileDTO } from '@webshop/shared'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, call, hasCode } from '../../api/client.ts'
import { keepAnswer, orderKey } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { focusMain } from '../../lib/focus.ts'
import { formatDate } from '../../lib/format.ts'
import { splitLines, withdrawalState, type WithdrawalState } from '../../lib/withdrawal.ts'
import { Button, ErrorNote, TextLink } from '../../ui/controls.tsx'
import { OrderLines } from '../../ui/OrderLines.tsx'
import { Loaded, PageHeading, Section } from '../../ui/page.tsx'
import { WriteToUs } from '../../ui/WriteToUs.tsx'
import { useOrder } from '../hooks/useOrder.ts'
import { StatementText } from './OrderWithdrawal.tsx'
import { WithdrawForm } from './WithdrawForm.tsx'
import { WithdrawItems } from './WithdrawItems.tsx'

/** From the page of an order. The shop knows who it is and what was ordered, so nothing has to be typed. */
export function WithdrawOrder({ orderId, user }: { orderId: string; user: ProfileDTO }) {
  const order = useOrder(orderId, false)
  const [refusal, setRefusal] = useState<string>()
  // It belongs to another account. Its owner can still withdraw with the form.
  if (hasCode(order.error, 'order.not_found')) return <WithdrawForm user={user} />
  return (
    <>
      <TextLink to={`/orders/${orderId}`} className="text-sm">Back to the order</TextLink>
      <div className="mt-2">
        <PageHeading title="Withdraw from contract" />
        <Loaded query={order}>
          {(data) => {
            const state = withdrawalState(data)
            return state === 'possible' ? <Statement key={data.withdrawal?.statedAt} order={data} user={user} onRefused={setRefusal} /> : <NotPossible order={data} state={state} refusal={refusal} />
          }}
        </Loaded>
      </div>
    </>
  )
}

const REASONS: Record<Exclude<WithdrawalState, 'possible' | 'open'>, ReactNode> = {
  bankIsWorking: <>Your bank is still working on the payment. To withdraw now, <WriteToUs />.</>,
  unpaid: 'This order is waiting for your payment, so you can simply cancel it on its page.',
  cancelled: 'This order was canceled, so there is nothing to withdraw from.',
  refunded: 'This order was refunded, so there is nothing to withdraw from.',
}

const NotPossible = ({ order, state, refusal }: {
  order: OrderDTO
  state: Exclude<WithdrawalState, 'possible'>
  /** What the server said when somebody tried it from here. */
  refusal: string | undefined
}) => (
  <Section title={`Order ${order.number}`} className="space-y-3 text-sm">
    {state === 'open' ? <><ErrorNote>{refusal}</ErrorNote><StatementText order={order} /></> : <p>{REASONS[state]}</p>}
  </Section>
)

function Statement({ order, user, onRefused }: { order: OrderDTO; user: ProfileDTO; onRefused: (message: string) => void }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { withdrawn, left } = splitLines(order)
  const isMore = withdrawn.length > 0
  const hasChoice = left.length > 1
  // Nothing is ticked for somebody who adds items: they came for some of them, and what is stated cannot be taken back here.
  const initial = hasChoice && isMore ? [] : order.lines.length > 1 ? left.map(({ productId }) => productId) : null
  const form = useForm(withdrawOrderDTO, { productIds: initial }, async (body) => {
    // The answer to a second try is the same statement, so a click after a lost answer does no harm.
    const answer = await call(api.orders.withdraw, { params: { id: order.id }, body }).catch(async (error: unknown) => {
      if (error instanceof ApiError && hasCode(error, 'order.wrong_status')) {
        // The order has changed since. With the new order, this page says what is true now.
        onRefused(error.message)
        await client.invalidateQueries({ queryKey: orderKey(order.id) })
        focusMain()
      }
      throw error
    })
    await keepAnswer(client, orderKey(order.id), answer)
    void navigate(`/orders/${order.id}`, { replace: true })
  })
  const row = 'flex flex-col sm:flex-row sm:gap-4'
  const name = 'text-muted sm:w-40 sm:shrink-0'
  const value = 'min-w-0 font-medium [overflow-wrap:anywhere]'
  return (
    <Section title="Your statement" isTitleHidden>
      <form noValidate onSubmit={form.submit} className="space-y-5">
        <p className="text-sm">
          With the button below, you {isMore && 'also '}withdraw from the contract for {hasChoice ? 'the items that are ticked' : isMore ? 'the last item' : 'this order'}.
          {isMore && ' What you withdrew from before stays withdrawn.'}
        </p>
        <dl className="space-y-2.5 text-sm">
          <div className={row}><dt className={name}>Name</dt><dd className={value}>{user.name}</dd></div>
          <div className={row}><dt className={name}>Order</dt><dd className={value}>{order.number} of {formatDate(order.createdAt)}</dd></div>
          <div className={row}><dt className={name}>We confirm it to</dt><dd className={value}>{user.email}</dd></div>
        </dl>
        {isMore && (
          <div className="space-y-3 border-t border-line pt-4">
            <h3 className="text-sm font-medium">Already withdrawn</h3>
            <OrderLines lines={withdrawn} currency={order.currency} />
          </div>
        )}
        <div className="space-y-3 border-t border-line pt-4">
          {isMore && !hasChoice && <h3 className="text-sm font-medium">Item that you add</h3>}
          {hasChoice
            ? <WithdrawItems title={isMore ? 'Items that you add' : 'Items that you withdraw from'} lines={left} currency={order.currency} field={form.field('productIds')} />
            : <OrderLines lines={left} currency={order.currency} />}
        </div>
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Confirm withdrawal</Button>
      </form>
    </Section>
  )
}
