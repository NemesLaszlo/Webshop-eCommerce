import { saveProductDTO, toDecimalText, type AdminProductDTO, type Currency } from '@webshop/shared'
import type { z } from 'zod'
import { moneyText } from '../../lib/textSchemas.ts'

/** What the server takes, with the price as it is typed. */
export const productSchema = (currency: Currency) => saveProductDTO.extend({
  price: moneyText(currency).pipe(saveProductDTO.shape.price),
  // The form always has one, so it needs no default.
  description: saveProductDTO.shape.description.unwrap(),
})

export type ProductValues = z.input<ReturnType<typeof productSchema>>

export const EMPTY_PRODUCT: ProductValues = { name: '', slug: '', brand: '', category: '', description: '', price: '', imageIds: [], isActive: true }

export const toProductValues = ({ name, slug, brand, category, description, price, imageIds, isActive }: AdminProductDTO, currency: Currency): ProductValues => ({
  name, slug, brand, category, description, price: toDecimalText(price, currency), imageIds, isActive,
})

/** Whether there is nothing to save. */
export const isSame = (a: ProductValues, b: ProductValues): boolean =>
  (Object.keys(EMPTY_PRODUCT) as (keyof ProductValues)[]).every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))
