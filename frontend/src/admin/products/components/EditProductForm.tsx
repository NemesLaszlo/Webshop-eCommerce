import { useQueryClient } from '@tanstack/react-query'
import { api, type AdminProductDTO } from '@webshop/shared'
import { TriangleAlert } from 'lucide-react'
import { useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { call, hasCode } from '../../../api/client.ts'
import { keepAnswer, read, useConfig, useRefresh } from '../../../api/queries.ts'
import { useForm } from '../../../hooks/useForm.ts'
import { placeError } from '../../../lib/serverErrors.ts'
import { Button, ErrorNote, Notice, TextLink } from '../../../ui/controls.tsx'
import { CARD } from '../../../ui/styles.ts'
import { LeaveGuard } from '../../components/LeaveGuard.tsx'
import { useUploads } from '../hooks/useUploads.ts'
import { isSame, productSchema, toProductValues } from '../lib/productForm.ts'
import { PictureField } from './PictureField.tsx'
import { ProductFields } from './ProductFields.tsx'

export function EditProductForm({ edited, current, onLoad }: {
  /** The version that the form started with. */
  edited: AdminProductDTO
  /** The newest version that is known. */
  current: AdminProductDTO
  /** Starts again with the newest version. */
  onLoad: () => void
}) {
  const { currency } = useConfig()
  const client = useQueryClient()
  const refresh = useRefresh()
  const { state } = useLocation() as { state: { isNew?: boolean } | null }
  const [saved, setSaved] = useState(edited)
  const [savedValues, setSavedValues] = useState(() => toProductValues(edited, currency))
  /** What was in the fields when it was sent. Somebody may type on while the answer is on its way. */
  const sentValues = useRef(savedValues)
  // The address keeps its state, so a later version must not say it again.
  const [message, setMessage] = useState(state?.isNew && edited.version === 1 ? 'The product is added.' : '')

  const form = useForm(productSchema(currency), savedValues, async (input) => {
    setMessage('')
    const params = { id: saved.id }
    const product = await call(api.admin.updateProduct, { params, body: { ...input, version: saved.version } }).catch((error: unknown) => {
      if (hasCode(error, 'product.changed_meanwhile')) void refresh(api.admin.product)
      return placeError({ 'product.slug_taken': 'slug' })(error)
    })
    // First, or the new version would look like one of somebody else.
    setSaved(product)
    setSavedValues(sentValues.current)
    await keepAnswer(client, read(api.admin.product, { params }).queryKey, product)
    void refresh(api.admin.products, api.admin.overview, api.catalog.products, api.catalog.product, api.catalog.categories)
    setMessage('Saved.')
  })
  const imageIds = form.field('imageIds')
  const pictures = useUploads(imageIds.value, imageIds.onChange)
  const isDirty = !isSame(form.values, savedValues) || pictures.isUploading
  const isOutdated = current.version > saved.version

  return (
    <form
      noValidate className={`${CARD} p-4 sm:p-5`}
      onSubmit={(event) => {
        if (pictures.isUploading || form.isBusy) return event.preventDefault()
        sentValues.current = form.values
        form.submit(event)
      }}
    >
      <ProductFields field={form.field} savedSlug={saved.slug}>
        <div className="sm:col-span-2">
          <PictureField {...imageIds} uploads={pictures} />
        </div>
      </ProductFields>
      <div className="mt-5 space-y-4">
        {isOutdated
          ? (
            <Notice role="alert" look={{ tone: 'amber', icon: TriangleAlert }}>
              <p className="font-semibold">Somebody else changed this product</p>
              <p className="mt-1">
                {isDirty ? 'What you typed is still here, but it cannot be saved over the newer version. Copy what you need, then load the new version.' : 'Load the new version before you change something.'}
              </p>
              <Button className="mt-3" onClick={onLoad}>{isDirty ? 'Drop my changes and load the new version' : 'Load the new version'}</Button>
            </Notice>
          )
          : <ErrorNote>{form.error}</ErrorNote>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" look="primary" disabled={isOutdated} isBusy={form.isBusy || pictures.isUploading}>{pictures.isUploading ? 'Uploading pictures…' : 'Save'}</Button>
          {saved.isActive && <TextLink to={`/products/${saved.slug}`} className="text-sm">See it in the shop</TextLink>}
          <p role="status" className="text-sm text-muted">{isDirty ? '' : message}</p>
        </div>
      </div>
      <LeaveGuard isDirty={isDirty} />
    </form>
  )
}
