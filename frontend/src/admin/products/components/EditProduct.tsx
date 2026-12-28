import type { AdminProductDTO } from '@webshop/shared'
import { useRef, useState } from 'react'
import { EditProductForm } from './EditProductForm.tsx'

/** Holds which version of the product is being edited. A newer one replaces it only when somebody asks for that. */
export function EditProduct({ product }: { product: AdminProductDTO }) {
  const [edited, setEdited] = useState(product)
  const place = useRef<HTMLDivElement>(null)
  return (
    <div ref={place} tabIndex={-1} className="min-w-0 outline-none">
      <EditProductForm
        // A new form, so that nothing of the old version stays, also no error.
        key={edited.version} edited={edited} current={product}
        onLoad={() => {
          setEdited(product)
          // The button that was pressed is gone.
          place.current?.focus()
        }}
      />
    </div>
  )
}
