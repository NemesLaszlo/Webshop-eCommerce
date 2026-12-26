import type { AdjustStockDTO, AdminProductDTO, CreateProductDTO, PageDTO, QueryAdminProductsDTO, SaveProductDTO, UpdateProductDTO } from '@webshop/shared'
import { ObjectId, type Filter } from 'mongodb'
import { isDuplicateKey, type Database } from '../database/database.ts'
import type { ProductDocument } from '../database/documents.ts'
import { findPage } from '../database/findPage.ts'
import { containsAllWords, normalizeText } from '../database/search.ts'
import { Errors } from '../errors.ts'
import type { ImageService } from './image.service.ts'
import { toAdminProductDTO } from './product.mapper.ts'

/** From this stock down, the overview warns. */
export const LOW_STOCK = 5
const KEPT_ADJUSTMENTS = 20

/** What admins do with products. A product is never deleted, only made inactive, because orders and reviews refer to it. */
export class ProductService {
  private readonly database: Database
  private readonly images: ImageService

  constructor(database: Database, images: ImageService) {
    this.database = database
    this.images = images
  }

  query(input: QueryAdminProductsDTO): Promise<PageDTO<AdminProductDTO>> {
    const conditions: Filter<ProductDocument>[] = input.search ? containsAllWords(input.search).map((word) => ({ searchText: word })) : []
    if (input.lowStock) conditions.push({ isActive: true, stock: { $lte: LOW_STOCK } })
    if (input.isActive !== undefined) conditions.push({ isActive: input.isActive })
    return findPage(this.database.products, conditions.length ? { $and: conditions } : {}, { createdAt: -1, _id: -1 }, input, toAdminProductDTO)
  }

  async get(id: ObjectId): Promise<AdminProductDTO> {
    const product = await this.database.products.findOne({ _id: id })
    if (!product) throw Errors.productNotFound()
    return toAdminProductDTO(product)
  }

  async create({ stock, ...input }: CreateProductDTO): Promise<AdminProductDTO> {
    const now = new Date()
    const product: ProductDocument = {
      _id: new ObjectId(), ...(await this.toFields(input)), stock, reviewCount: 0, ratingSum: 0, rating: null, version: 1, createdAt: now, updatedAt: now,
      lastAdjustmentIds: [],
    }
    await this.refuseTakenSlug(() => this.database.products.insertOne(product))
    return toAdminProductDTO(product)
  }

  async update(id: ObjectId, { version, ...input }: UpdateProductDTO): Promise<AdminProductDTO> {
    const before = await this.database.products.findOne({ _id: id }, { projection: { version: 1, imageIds: 1 } })
    if (!before) throw Errors.productNotFound()
    if (before.version !== version) throw Errors.productChanged()
    const fields = await this.toFields(input)
    // Also those that stay, which does no harm. Before the product changes: a server that stops in between must not cost the others their last day.
    await this.images.release(before.imageIds)
    const product = await this.refuseTakenSlug(() => this.database.products.findOneAndUpdate(
      { _id: id, version }, { $set: { ...fields, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: 'after' },
    ))
    if (!product) throw Errors.productChanged()
    return toAdminProductDTO(product)
  }

  /**
   * A change that is sent again counts once, for as long as no 20 newer ones of the same product came after it. That has no limit in
   * time, and the list is written together with the stock and does not grow.
   */
  async adjustStock(id: ObjectId, { adjustmentId, change }: AdjustStockDTO): Promise<AdminProductDTO> {
    const changed = await this.database.products.findOneAndUpdate(
      { _id: id, lastAdjustmentIds: { $ne: adjustmentId }, stock: { $gte: -change } },
      {
        $inc: { stock: change },
        $set: { updatedAt: new Date() },
        $push: { lastAdjustmentIds: { $each: [adjustmentId], $slice: -KEPT_ADJUSTMENTS } },
      },
      { returnDocument: 'after' },
    )
    if (changed) return toAdminProductDTO(changed)
    const product = await this.database.products.findOne({ _id: id })
    if (!product) throw Errors.productNotFound()
    if (!product.lastAdjustmentIds.includes(adjustmentId)) throw Errors.insufficientStock(product.name)
    return toAdminProductDTO(product)
  }

  private async toFields(input: SaveProductDTO) {
    const imageIds = input.imageIds.map((id) => new ObjectId(id))
    await this.images.reserve(imageIds)
    return { ...input, imageIds, searchText: normalizeText(`${input.name} ${input.brand} ${input.category}`) }
  }

  private async refuseTakenSlug<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save()
    } catch (error) {
      throw isDuplicateKey(error) ? Errors.slugTaken() : error
    }
  }
}
