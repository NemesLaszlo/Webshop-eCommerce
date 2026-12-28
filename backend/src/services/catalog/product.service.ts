import {
  type AdjustStockDTO, type AdminProductDTO, type CreateProductDTO, type PageDTO, type QueryAdminProductsDTO, type SaveProductDTO, type UpdateProductDTO,
} from '@webshop/shared'
import { ObjectId, type Filter } from 'mongodb'
import { isDuplicateKey, type Database } from '../../database/database.ts'
import { findPage } from '../../database/findPage.ts'
import { containsAllWords, normalizeText } from '../../database/search.ts'
import { Errors } from '../../errors.ts'
import type { ProductDocument } from '../../models/catalog/product.document.ts'
import { toAdminProductDTO } from '../../models/catalog/product.mapper.ts'
import type { PictureSettings } from '../../settings/pictures.ts'
import type { ShopSettings } from '../../settings/shop.ts'
import type { CatalogCache } from './catalogCache.ts'
import type { ImageService } from './image.service.ts'

const KEPT_ADJUSTMENTS = 20

/** What admins do with products. A product is never deleted, only made inactive, because orders and reviews refer to it. */
export class ProductService {
  private readonly database: Database
  private readonly images: ImageService
  private readonly cache: CatalogCache
  private readonly shop: ShopSettings
  private readonly pictures: PictureSettings

  constructor(services: { database: Database; images: ImageService; cache: CatalogCache; shop: ShopSettings; pictures: PictureSettings }) {
    this.database = services.database
    this.images = services.images
    this.cache = services.cache
    this.shop = services.shop
    this.pictures = services.pictures
  }

  query(input: QueryAdminProductsDTO): Promise<PageDTO<AdminProductDTO>> {
    const conditions: Filter<ProductDocument>[] = input.search ? containsAllWords(input.search).map((word) => ({ searchText: word })) : []
    if (input.lowStock) conditions.push({ isActive: true, stock: { $lte: this.shop.lowStock } })
    if (input.isActive !== undefined) conditions.push({ isActive: input.isActive })
    return findPage(this.database.products, conditions.length ? { $and: conditions } : {}, { createdAt: -1, _id: -1 }, input, toAdminProductDTO)
  }

  async get(id: ObjectId): Promise<AdminProductDTO> {
    const product = await this.database.products.findOne({ _id: id })
    if (!product) throw Errors.productNotFound()
    return toAdminProductDTO(product)
  }

  async create({ stock, ...input }: CreateProductDTO): Promise<AdminProductDTO> {
    this.refuseTooManyPictures(input, this.pictures.perProduct)
    const now = new Date()
    const product: ProductDocument = {
      _id: new ObjectId(), ...(await this.toFields(input)), stock, reviewCount: 0, ratingSum: 0, rating: null, version: 1, createdAt: now, updatedAt: now,
      lastAdjustmentIds: [],
    }
    await this.refuseTakenSlug(() => this.database.products.insertOne(product))
    await this.cache.clear()
    return toAdminProductDTO(product)
  }

  async update(id: ObjectId, { version, ...input }: UpdateProductDTO): Promise<AdminProductDTO> {
    const before = await this.database.products.findOne({ _id: id }, { projection: { imageIds: 1 } })
    if (!before) throw Errors.productNotFound()
    // A product can have more from before the setting was lowered. Its price has to be editable without removing pictures.
    this.refuseTooManyPictures(input, Math.max(this.pictures.perProduct, before.imageIds.length))
    const fields = await this.toFields(input)
    // Before the product changes, so that the pictures it no longer shows still stay for a day if the server stops right after the change.
    // Those that it keeps are stamped too, which does no harm.
    await this.images.release(before.imageIds)
    const product = await this.refuseTakenSlug(() => this.database.products.findOneAndUpdate(
      { _id: id, version }, { $set: { ...fields, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: 'after' },
    ))
    if (!product) throw Errors.productChanged()
    await this.cache.clear()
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
    const product = changed ?? await this.database.products.findOne({ _id: id })
    if (!product) throw Errors.productNotFound()
    if (!product.lastAdjustmentIds.includes(adjustmentId)) throw Errors.insufficientStock(product.name)
    // Also for a change that was sent again: the server may have stopped before the first one came to this line.
    await this.cache.clear()
    return toAdminProductDTO(product)
  }

  private refuseTooManyPictures({ imageIds }: SaveProductDTO, max: number): void {
    if (imageIds.length > max) throw Errors.invalidInput({ imageIds: [`A product can have at most ${max} pictures.`] })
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
