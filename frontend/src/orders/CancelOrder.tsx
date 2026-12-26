import { api, type OrderDTO } from '@webshop/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { call, hasCode } from '../api/client.ts'
import { keepAnswer, orderKey, useRefresh } from '../api/queries.ts'
import { reword, TOO_MANY_PAYMENT_CALLS } from '../lib/serverErrors.ts'
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx'
import { Button } from '../ui/controls.tsx'

export function CancelOrder({ order }: { order: OrderDTO }) {
  const client = useQueryClient()
  const refresh = useRefresh()
  const [isOpen, setOpen] = useState(false)
  const cancel = async () => {
    const answer = await call(api.orders.cancel, { params: { id: order.id } })
      .catch((error: unknown) => {
        // It was paid in the meantime, so the page behind the dialog is old.
        if (hasCode(error, 'order.wrong_status', 'payment.in_progress')) {
          void client.invalidateQueries({ queryKey: orderKey(order.id) })
          void refresh(api.orders.list)
        }
        throw error
      })
      .catch(reword({ 'generic.too_many_requests': TOO_MANY_PAYMENT_CALLS }))
    setOpen(false)
    await keepAnswer(client, orderKey(order.id), answer)
    void refresh(api.orders.list, api.catalog.product, api.catalog.products)
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}>Cancel the order</Button>
      {isOpen && (
        <ConfirmDialog title={`Cancel order ${order.number}?`} action="Cancel the order" look="danger" keep="Keep the order" onConfirm={cancel} onClose={() => setOpen(false)}>
          <p>The products go back on sale. You have not paid, so nothing is charged.</p>
        </ConfirmDialog>
      )}
    </>
  )
}
