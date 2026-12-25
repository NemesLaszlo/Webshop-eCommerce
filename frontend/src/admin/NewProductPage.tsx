import { useQueryClient } from '@tanstack/react-query'
import { api, createProductDTO } from '@webshop/shared'
import { useRef } from 'react'
import { useNavigate } from 'react-router'
import { call } from '../api/client.ts'
import { read, useConfig } from '../api/queries.ts'
import { placeError } from '../lib/placeError.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { TextField } from '../ui/fields.tsx'
import { PageHeading } from '../ui/page.tsx'
import { CARD } from '../ui/styles.ts'
import { LeaveGuard } from './LeaveGuard.tsx'
import { PictureField } from './PictureField.tsx'
import { ProductFields } from './ProductFields.tsx'
import { EMPTY_PRODUCT, isSame, productSchema } from './productForm.ts'
import { wholeNumberText } from './textSchemas.ts'
import { useRefresh } from './useRefresh.ts'
import { useUploads } from './useUploads.ts'

export function Component() {
  const { currency } = useConfig()
  const client = useQueryClient()
  const navigate = useNavigate()
  const refresh = useRefresh()
  const isSaved = useRef(false)
  const schema = productSchema(currency).extend({ stock: wholeNumberText.pipe(createProductDTO.shape.stock) })
  const form = useForm(schema, { ...EMPTY_PRODUCT, stock: '0' }, async (body) => {
    const product = await call(api.admin.createProduct, { body }).catch(placeError({ 'product.slug_taken': 'slug' }))
    client.setQueryData(read(api.admin.product, { params: { id: product.id } }).queryKey, product)
    void refresh(api.admin.products, api.admin.overview, api.catalog.products, api.catalog.categories)
    isSaved.current = true
    await navigate(`/admin/products/${product.id}`, { replace: true, state: { isNew: true } })
  })
  const pictures = useUploads(form.values.imageIds, (imageIds) => form.set({ imageIds }))
  const isDirty = !isSame(form.values, EMPTY_PRODUCT) || form.values.stock !== '0' || pictures.isUploading

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading title="Add product" />
      <form
        noValidate className={`${CARD} p-4 sm:p-5`}
        onSubmit={(event) => {
          if (pictures.isUploading) event.preventDefault()
          else form.submit(event)
        }}
      >
        <ProductFields field={form.field}>
          <TextField {...form.field('stock')} label="In stock" inputMode="numeric" autoComplete="off" />
          <div className="sm:col-span-2">
            <PictureField
              value={form.values.imageIds} onChange={(imageIds) => form.set({ imageIds })}
              uploads={pictures.uploads} onAdd={pictures.add} onRetry={pictures.retry} onDismiss={pictures.dismiss}
            />
          </div>
        </ProductFields>
        <div className="mt-5 space-y-4">
          <ErrorNote>{form.error}</ErrorNote>
          <Button type="submit" look="primary" isBusy={form.isBusy || pictures.isUploading}>{pictures.isUploading ? 'Uploading pictures…' : 'Add product'}</Button>
        </div>
      </form>
      <LeaveGuard isDirty={isDirty} isSaved={isSaved} />
    </div>
  )
}
