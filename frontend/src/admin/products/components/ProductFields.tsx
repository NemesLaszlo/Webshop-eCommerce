import { toSlug } from '@webshop/shared'
import { useState, type ReactNode } from 'react'
import { useConfig } from '../../../api/queries.ts'
import type { FieldProps } from '../../../hooks/useForm.ts'
import { CategoryField } from '../../../ui/CategoryField.tsx'
import { Checkbox, TextArea, TextField } from '../../../ui/fields.tsx'
import type { ProductValues } from '../lib/productForm.ts'

/** The fields that a new product and an old one share. */
export function ProductFields({ field, savedSlug, children }: {
  field: ((name: Exclude<keyof ProductValues, 'isActive' | 'imageIds'>) => FieldProps<string>) & ((name: 'isActive') => FieldProps<boolean>)
  /** The address that a product has already. */
  savedSlug?: string
  /** What stands before the last fields: the pictures, and the stock of a new product. */
  children: ReactNode
}) {
  const { currency } = useConfig()
  const name = field('name')
  const slug = field('slug')
  const [isSlugByHand, setSlugByHand] = useState(savedSlug !== undefined)
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        {...name} label="Name" autoComplete="off" className="sm:col-span-2"
        onChange={(value) => {
          name.onChange(value)
          if (!isSlugByHand) slug.onChange(toSlug(value))
        }}
      />
      <TextField
        {...slug} label="Web address" autoComplete="off" className="sm:col-span-2"
        hint={savedSlug !== undefined && slug.value !== savedSlug ? 'Links to the old address stop working.' : `The page of the product: /products/${slug.value || '…'}`}
        onChange={(value) => {
          // An empty field gets suggestions again.
          setSlugByHand(value !== '')
          slug.onChange(value)
        }}
      />
      <TextField {...field('brand')} label="Brand" autoComplete="off" />
      <CategoryField {...field('category')} />
      <TextField {...field('price')} label={`Price in ${currency.toUpperCase()}, with tax`} inputMode="decimal" autoComplete="off" />
      {children}
      <div className="sm:col-span-2"><TextArea {...field('description')} label="Description" rows={6} /></div>
      <div className="sm:col-span-2"><Checkbox {...field('isActive')} label="Active: customers can see and buy it" /></div>
    </div>
  )
}
