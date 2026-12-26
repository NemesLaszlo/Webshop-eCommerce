import { HIGHEST_PICTURES_PER_PRODUCT } from '@webshop/shared'
import { z } from 'zod'
import { optional, wholeNumber } from './values.ts'

export const pictureSettings = z.object({
  /** The largest file. The server reads a whole file into its memory. */
  PICTURE_MAX_MB: optional(wholeNumber(1, 50).prefault('8')),
  /** Refuses small files that unpack to enormous pictures. A PNG of 200 megapixels would need almost 1 GB of memory. */
  PICTURE_MAX_MEGAPIXELS: optional(wholeNumber(1, 100).prefault('50')),
  PICTURES_PER_PRODUCT: optional(wholeNumber(1, HIGHEST_PICTURES_PER_PRODUCT).prefault('8')),
}).transform((values) => ({
  maxMb: values.PICTURE_MAX_MB,
  maxMegapixels: values.PICTURE_MAX_MEGAPIXELS,
  perProduct: values.PICTURES_PER_PRODUCT,
}))
export type PictureSettings = z.output<typeof pictureSettings>
