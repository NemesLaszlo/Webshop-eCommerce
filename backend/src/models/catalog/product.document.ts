import type { ObjectId } from 'mongodb'

export interface ProductDocument {
  _id: ObjectId
  slug: string
  name: string
  brand: string
  category: string
  description: string
  price: number
  imageIds: ObjectId[]
  stock: number
  isActive: boolean
  reviewCount: number
  ratingSum: number
  /** ratingSum / reviewCount, stored for sorting. Null without a review. */
  rating: number | null
  /** Name, brand and category in small letters without accents. */
  searchText: string
  /** Grows with every edit, but not when the stock changes. */
  version: number
  createdAt: Date
  updatedAt: Date
  /** The newest changes of the stock by admins. See `ProductService.adjustStock`. */
  lastAdjustmentIds: string[]
}
