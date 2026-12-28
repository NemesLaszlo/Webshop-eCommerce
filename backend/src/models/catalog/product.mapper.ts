import type { AdminProductDTO, ProductDTO, ProductSummaryDTO, ReviewDTO } from '@webshop/shared'
import type { ProductDocument } from './product.document.ts'
import type { ReviewDocument } from './review.document.ts'

export const toProductSummaryDTO = (product: ProductDocument): ProductSummaryDTO => ({
  id: product._id.toHexString(),
  slug: product.slug,
  name: product.name,
  brand: product.brand,
  category: product.category,
  price: product.price,
  imageId: product.imageIds[0]?.toHexString() ?? null,
  isInStock: product.stock > 0,
  rating: product.rating,
  reviewCount: product.reviewCount,
})

export const toProductDTO = (product: ProductDocument): ProductDTO => ({
  ...toProductSummaryDTO(product),
  description: product.description,
  imageIds: product.imageIds.map((id) => id.toHexString()),
  stock: product.stock,
})

export const toAdminProductDTO = (product: ProductDocument): AdminProductDTO => ({
  ...toProductDTO(product),
  isActive: product.isActive,
  version: product.version,
  createdAt: product.createdAt.toISOString(),
  updatedAt: product.updatedAt.toISOString(),
})

export const toReviewDTO = (review: ReviewDocument): ReviewDTO => ({
  id: review._id.toHexString(),
  author: review.author,
  rating: review.rating,
  comment: review.comment,
  updatedAt: review.updatedAt.toISOString(),
})
