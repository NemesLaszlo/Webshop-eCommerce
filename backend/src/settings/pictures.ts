import { HIGHEST_PICTURES_PER_PRODUCT } from '@webshop/shared'
import { z } from 'zod'
import { optional, size, wholeNumber } from './values.ts'

export const LARGEST_PART = '20mb'

export const pictureSettings = z.object({
  /** The largest file. The server reads a whole file into its memory. */
  PICTURE_MAX_MB: optional(wholeNumber(1, 50).prefault('8')),
  /** Below 1 MB, which is the limit of nginx when nobody changes it. Much smaller ones would make hundreds of parts of a large file. */
  PICTURE_PART_SIZE: optional(size('256kb', LARGEST_PART).prefault('900kb')),
  /** Refuses small files that unpack to enormous pictures. How much memory one needs is in `docs/deployment.md`. */
  PICTURE_MAX_MEGAPIXELS: optional(wholeNumber(1, 100).prefault('50')),
  PICTURES_PER_PRODUCT: optional(wholeNumber(1, HIGHEST_PICTURES_PER_PRODUCT).prefault('8')),
}).transform((values) => ({
  maxMb: values.PICTURE_MAX_MB,
  partSize: values.PICTURE_PART_SIZE,
  maxMegapixels: values.PICTURE_MAX_MEGAPIXELS,
  perProduct: values.PICTURES_PER_PRODUCT,
}))
export type PictureSettings = z.output<typeof pictureSettings>
