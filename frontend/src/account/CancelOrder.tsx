import { api, type OrderDTO } from '@webshop/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { call, hasCode } from '../api/client.ts'
import { read } from '../api/queries.ts'
import { reword, TOO_MANY_PAYMENT_CALLS } from '../lib/reword.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { Dialog, DialogActions } from '../ui/Dialog.tsx'

export function CancelOrder({ order }: { order: OrderDTO }) {
  const client = useQueryClient()
  const [isOpen, setOpen] = useState(false)
  const { queryKey } = read(api.orders.get, { params: { id: order.id } })
  const cancel = useMutation({
    mutationFn: () => call(api.orders.cancel, { params: { id: order.id } }).catch(reword({ 'generic.too_many_requests': TOO_MANY_PAYMENT_CALLS })),
    onSuccess: (cancelled) => {
      setOpen(false)
      client.setQueryData(queryKey, cancelled)
      void client.invalidateQueries({ queryKey: [api.orders.list.path] })
      void client.invalidateQueries({ queryKey: [api.catalog.product.path] })
    },
    onError: (error) => {
      // It was paid in the meantime, so the page behind the dialog is old.
      if (hasCode(error, 'order.wrong_status', 'payment.in_progress')) void client.invalidateQueries({ queryKey })
    },
  })
  const open = () => {
    cancel.reset()
    setOpen(true)
  }
  return (
    <>
      <Button onClick={open}>Cancel the order</Button>
      {isOpen && (
        <Dialog title={`Cancel order ${order.number}?`} onClose={() => setOpen(false)}>
          <div className="space-y-3 text-sm">
            <p>The products go back into the shop. You have not paid, so nothing is charged.</p>
            <ErrorNote>{cancel.error?.message}</ErrorNote>
          </div>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Keep the order</Button>
            <Button look="danger" isBusy={cancel.isPending} onClick={() => cancel.mutate()}>Cancel the order</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  )
}
