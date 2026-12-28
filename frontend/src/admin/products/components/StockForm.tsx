import { useQueryClient } from '@tanstack/react-query'
import { adjustStockDTO, api, type AdminProductDTO } from '@webshop/shared'
import { Boxes } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { call, hasCode } from '../../../api/client.ts'
import { keepAnswer, read, useRefresh } from '../../../api/queries.ts'
import { useForm } from '../../../hooks/useForm.ts'
import { useSentIds } from '../../../hooks/useSentIds.ts'
import { formatNumber } from '../../../lib/format.ts'
import { placeError, reword } from '../../../lib/serverErrors.ts'
import { Button, ErrorNote } from '../../../ui/controls.tsx'
import { TextField } from '../../../ui/fields.tsx'
import { Section } from '../../../ui/page.tsx'
import { Select } from '../../../ui/Select.tsx'
import { wholeNumberText } from '../../lib/textSchemas.ts'

const OPTIONS = [{ value: 'add', label: 'Add' }, { value: 'take', label: 'Take away' }] as const
const schema = z.object({
  direction: z.enum(['add', 'take']),
  amount: wholeNumberText.pipe(adjustStockDTO.shape.change),
})

/** The stock changes by a difference, never to a number: an order could have taken something since the page was opened. */
export function StockForm({ product }: { product: AdminProductDTO }) {
  const client = useQueryClient()
  const refresh = useRefresh()
  const sent = useSentIds()
  const [message, setMessage] = useState('')
  const form = useForm(schema, { direction: 'add', amount: '' }, async ({ direction, amount }, set) => {
    setMessage('')
    const params = { id: product.id }
    const change = direction === 'add' ? amount : -amount
    const adjustmentId = sent.idOf(change)
    const changed = await call(api.admin.adjustStock, { params, body: { adjustmentId, change } }).catch((error: unknown) => {
      if (hasCode(error, 'product.insufficient_stock')) void refresh(api.admin.product)
      throw error
    }).catch(reword({ offline: 'The connection was lost. Please try again: the change counts only once.' })).catch(placeError({ 'product.insufficient_stock': 'amount' }))
    // The admin sees the right number from now on, so whatever comes next is a new change.
    sent.forget()
    await keepAnswer(client, read(api.admin.product, { params }).queryKey, changed)
    void refresh(api.admin.products, api.admin.overview, api.catalog.products, api.catalog.product)
    set({ amount: '' })
    setMessage(`${direction === 'add' ? 'Added' : 'Took away'} ${formatNumber(amount)}.`)
  })
  return (
    <Section title="Stock" icon={Boxes}>
      <p className="mb-4 font-heading text-3xl font-bold">{formatNumber(product.stock)} <span className="font-sans text-sm font-normal text-muted">in stock now</span></p>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Select {...form.field('direction')} label="Change" options={[...OPTIONS]} />
          <TextField {...form.field('amount')} label="How many" inputMode="numeric" autoComplete="off" />
        </div>
        <ErrorNote>{form.error}</ErrorNote>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" isBusy={form.isBusy}>Change the stock</Button>
          <p role="status" className="text-sm text-muted">{message}</p>
        </div>
      </form>
    </Section>
  )
}
