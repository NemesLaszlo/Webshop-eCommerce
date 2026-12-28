import type { OwnReviewDTO, PageDTO, ReviewDTO, SaveReviewDTO } from '@webshop/shared'
import { ObjectId, type ClientSession } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { findPage } from '../../database/findPage.ts'
import { Errors } from '../../errors.ts'
import { toReviewDTO } from '../../models/catalog/product.mapper.ts'
import type { SignedInUser } from '../accounts/session.service.ts'
import type { UserService } from '../accounts/user.service.ts'
import type { CatalogCache } from './catalogCache.ts'

/**
 * Reviews of customers who bought the product, one for each customer and product. They are never cached, because they hold names. The
 * rating of a product is, so a change of it clears the catalog.
 */
export class ReviewService {
  private readonly database: Database
  private readonly users: UserService
  private readonly cache: CatalogCache

  constructor(database: Database, users: UserService, cache: CatalogCache) {
    this.database = database
    this.users = users
    this.cache = cache
  }

  async query(productId: ObjectId, input: { page: number; pageSize: number }): Promise<PageDTO<ReviewDTO>> {
    await this.checkForSale(productId)
    return this.findOf(productId, input)
  }

  /** For admins, who also have to see the reviews of a product that is not for sale. */
  async queryAny(productId: ObjectId, input: { page: number; pageSize: number }): Promise<PageDTO<ReviewDTO>> {
    if ((await this.database.products.countDocuments({ _id: productId }, { limit: 1 })) === 0) throw Errors.productNotFound()
    return this.findOf(productId, input)
  }

  async getOwn(productId: ObjectId, caller: SignedInUser): Promise<OwnReviewDTO> {
    await this.checkForSale(productId)
    const [canReview, review] = await Promise.all([
      this.hasBought(productId, caller), this.database.reviews.findOne({ productId, userId: caller.id }),
    ])
    return { canReview, review: review && toReviewDTO(review) }
  }

  async save(productId: ObjectId, caller: SignedInUser, input: SaveReviewDTO): Promise<ReviewDTO> {
    await this.checkForSale(productId)
    if (!(await this.hasBought(productId, caller))) throw Errors.purchaseNeeded()
    const { saved, changesRating } = await this.database.transaction(async (session) => {
      await this.users.lock(caller.id, session)
      const before = await this.database.reviews.findOne({ productId, userId: caller.id }, { session })
      const review = { _id: before?._id ?? new ObjectId(), productId, userId: caller.id, author: caller.name, ...input, updatedAt: new Date() }
      await this.database.reviews.replaceOne({ _id: review._id }, review, { upsert: true, session })
      await this.changeRating(productId, before ? 0 : 1, input.rating - (before?.rating ?? 0), session)
      return { saved: toReviewDTO(review), changesRating: before?.rating !== input.rating }
    })
    // Not for every new comment, or one customer could keep the cache empty.
    if (changesRating) await this.cache.clear()
    return saved
  }

  async delete(id: ObjectId): Promise<void> {
    await this.database.transaction(async (session) => {
      const review = await this.database.reviews.findOneAndDelete({ _id: id }, { session })
      if (!review) throw Errors.reviewNotFound()
      await this.changeRating(review.productId, -1, -review.rating, session)
    })
    await this.cache.clear()
  }

  private findOf(productId: ObjectId, input: { page: number; pageSize: number }): Promise<PageDTO<ReviewDTO>> {
    return findPage(this.database.reviews, { productId }, { updatedAt: -1, _id: -1 }, input, toReviewDTO)
  }

  /** The reviews of a product are hidden together with it. */
  private async checkForSale(productId: ObjectId): Promise<void> {
    if ((await this.database.products.countDocuments({ _id: productId, isActive: true }, { limit: 1 })) === 0) throw Errors.productNotFound()
  }

  /** Any order that was paid counts, also one that was sent back later. */
  private async hasBought(productId: ObjectId, caller: SignedInUser): Promise<boolean> {
    const filter = { 'customer.id': caller.id, 'lines.productId': productId, paidAt: { $ne: null } }
    return (await this.database.orders.countDocuments(filter, { limit: 1 })) > 0
  }

  private async changeRating(productId: ObjectId, count: number, sum: number, session: ClientSession): Promise<void> {
    await this.database.products.updateOne({ _id: productId }, [
      { $set: { reviewCount: { $add: ['$reviewCount', count] }, ratingSum: { $add: ['$ratingSum', sum] } } },
      { $set: { rating: { $cond: [{ $gt: ['$reviewCount', 0] }, { $divide: ['$ratingSum', '$reviewCount'] }, null] } } },
    ], { session })
  }
}
