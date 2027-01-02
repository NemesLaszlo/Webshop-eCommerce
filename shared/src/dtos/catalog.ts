import { z } from 'zod'
import { amountSchema, atMost, dateSchema, flagQuery, idSchema, longText, pageQuery, searchQuery, text } from '../common.ts'

export const PRODUCT_ORDERS = ['newest', 'priceAscending', 'priceDescending', 'rating', 'name'] as const
export type ProductOrder = (typeof PRODUCT_ORDERS)[number]

/** The widths in pixels in which every picture is stored. */
export const IMAGE_SIZES = { small: 480, large: 1200 } as const
export type ImageSize = keyof typeof IMAGE_SIZES
export const MAX_CATEGORY_LENGTH = 60
/** What the setting PICTURES_PER_PRODUCT can be at most. How many this shop allows is in its config, and only the server checks that. */
export const HIGHEST_PICTURES_PER_PRODUCT = 30
/** The overview names at most this many products that are running out. */
export const MAX_LOW_STOCK_NAMED = 10

/** Where a picture is served. A stored picture never changes, so browsers keep it for good. */
export const imageUrl = (imageId: string, size: ImageSize) => `/api/images/${imageId}/${size}`

export const productSummaryDTO = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  brand: z.string(),
  category: z.string(),
  price: amountSchema,
  imageId: idSchema.nullable(),
  isInStock: z.boolean(),
  /** The average of the reviews, from 1 to 5. Null without a review. */
  rating: z.number().nullable(),
  reviewCount: z.int(),
}).meta({ id: 'ProductSummaryDTO' })
export type ProductSummaryDTO = z.infer<typeof productSummaryDTO>

export const productDTO = productSummaryDTO.extend({
  description: z.string(),
  imageIds: z.array(idSchema),
  stock: z.int(),
}).meta({ id: 'ProductDTO' })
export type ProductDTO = z.infer<typeof productDTO>

export const queryProductsDTO = z.object({
  ...pageQuery,
  search: searchQuery,
  category: z.string().trim().max(MAX_CATEGORY_LENGTH).optional(),
  minPrice: z.coerce.number().pipe(amountSchema).optional(),
  maxPrice: z.coerce.number().pipe(amountSchema).optional(),
  inStock: flagQuery.optional(),
  order: z.enum(PRODUCT_ORDERS).default('newest'),
})
export type QueryProductsDTO = z.infer<typeof queryProductsDTO>

export const categoryDTO = z.object({ name: z.string(), productCount: z.int() }).meta({ id: 'CategoryDTO' })
export type CategoryDTO = z.infer<typeof categoryDTO>

export const slugSchema = z.string().max(120, atMost(120)).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Only small letters, digits and single hyphens.')

/** "Canon EOS 80D" becomes "canon-eos-80d". */
export const toSlug = (name: string) =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120).replace(/-+$/, '')

export const saveProductDTO = z.object({
  name: text(120),
  slug: slugSchema,
  brand: text(60),
  category: text(MAX_CATEGORY_LENGTH),
  description: longText(5_000),
  price: amountSchema.min(1, 'The price must be more than zero.'),
  imageIds: z.array(idSchema).max(HIGHEST_PICTURES_PER_PRODUCT).refine((ids) => new Set(ids).size === ids.length, 'Every picture may appear only once.'),
  /** Only active products are shown and sold. */
  isActive: z.boolean(),
}).meta({ id: 'SaveProductDTO' })
export type SaveProductDTO = z.infer<typeof saveProductDTO>

const MAX_PIECES = 1_000_000
const TOO_MANY_PIECES = 'At most 1,000,000.'

export const createProductDTO = saveProductDTO.extend({ stock: z.int().min(0).max(MAX_PIECES, TOO_MANY_PIECES) }).meta({ id: 'CreateProductDTO' })
export type CreateProductDTO = z.infer<typeof createProductDTO>

export const updateProductDTO = saveProductDTO.extend({
  /** The version that was edited. If somebody saved a newer one, the update is refused instead of overwriting it. */
  version: z.int(),
}).meta({ id: 'UpdateProductDTO' })
export type UpdateProductDTO = z.infer<typeof updateProductDTO>

/** The stock changes by a difference, because orders change it at the same time. */
export const adjustStockDTO = z.object({
  /** Made by the client, so that sending the same change twice counts it once. */
  adjustmentId: z.uuid(),
  change: z.int().min(-MAX_PIECES, TOO_MANY_PIECES).max(MAX_PIECES, TOO_MANY_PIECES).refine((change) => change !== 0, 'The change must not be zero.'),
}).meta({ id: 'AdjustStockDTO' })
export type AdjustStockDTO = z.infer<typeof adjustStockDTO>

export const adminProductDTO = productDTO.extend({
  isActive: z.boolean(),
  version: z.int(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
}).meta({ id: 'AdminProductDTO' })
export type AdminProductDTO = z.infer<typeof adminProductDTO>

export const queryAdminProductsDTO = z.object({ ...pageQuery, search: searchQuery, lowStock: flagQuery.optional(), isActive: flagQuery.optional() })
export type QueryAdminProductsDTO = z.infer<typeof queryAdminProductsDTO>

export const imageDTO = z.object({ id: idSchema }).meta({ id: 'ImageDTO' })
export type ImageDTO = z.infer<typeof imageDTO>

/** In bytes. A file that is larger than the setting PICTURE_MAX_MB is refused by the server. */
export const startUploadDTO = z.object({ size: z.int().min(1) }).meta({ id: 'StartUploadDTO' })
export type StartUploadDTO = z.infer<typeof startUploadDTO>

export const uploadDTO = z.object({
  id: idSchema,
  /** In bytes. Every part has this size, except for the last one, which has the rest. */
  partSize: z.int(),
  /** The first part has the index 0. */
  partCount: z.int(),
}).meta({ id: 'UploadDTO' })
export type UploadDTO = z.infer<typeof uploadDTO>

/** Where a part is sent, as it is, with PUT. */
export const uploadPartUrl = (uploadId: string, index: number) => `/api/admin/images/uploads/${uploadId}/parts/${index}`

export const reviewDTO = z.object({
  id: idSchema,
  author: z.string(),
  rating: z.int().min(1).max(5),
  comment: z.string(),
  updatedAt: dateSchema,
}).meta({ id: 'ReviewDTO' })
export type ReviewDTO = z.infer<typeof reviewDTO>

export const saveReviewDTO = z.object({ rating: z.int().min(1, 'Choose 1 to 5 stars.').max(5), comment: longText(2_000) }).meta({ id: 'SaveReviewDTO' })
export type SaveReviewDTO = z.infer<typeof saveReviewDTO>

export const ownReviewDTO = z.object({
  /** Only customers who bought the product may review it. */
  canReview: z.boolean(),
  review: reviewDTO.nullable(),
}).meta({ id: 'OwnReviewDTO' })
export type OwnReviewDTO = z.infer<typeof ownReviewDTO>
