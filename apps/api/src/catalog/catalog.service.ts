import type { CategoryDTO, PageDTO, ProductDTO, ProductOrder, ProductSummaryDTO, QueryProductsDTO } from '@webshop/contracts'
import type { Filter, Sort } from 'mongodb'
import type { Database } from '../database/database.ts'
import type { ProductDocument } from '../database/documents.ts'
import { findPage } from '../database/findPage.ts'
import { containsAllWords } from '../database/search.ts'
import { Errors } from '../errors.ts'
import { toProductDTO, toProductSummaryDTO } from './product.mapper.ts'

const SORTS: Record<ProductOrder, Sort> = {
  newest: { createdAt: -1, _id: -1 },
  priceAscending: { price: 1, _id: 1 },
  priceDescending: { price: -1, _id: -1 },
  rating: { rating: -1, reviewCount: -1, _id: -1 },
  name: { name: 1, _id: 1 },
}

/** The products as customers see them: only active ones. */
export class CatalogService {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  query(input: QueryProductsDTO): Promise<PageDTO<ProductSummaryDTO>> {
    const conditions: Filter<ProductDocument>[] = [{ isActive: true }]
    if (input.search) conditions.push(...containsAllWords(input.search).map((word) => ({ searchText: word })))
    if (input.category) conditions.push({ category: input.category })
    if (input.minPrice !== undefined) conditions.push({ price: { $gte: input.minPrice } })
    if (input.maxPrice !== undefined) conditions.push({ price: { $lte: input.maxPrice } })
    if (input.inStock) conditions.push({ stock: { $gt: 0 } })
    return findPage(this.database.products, { $and: conditions }, SORTS[input.order], input, toProductSummaryDTO)
  }

  async get(slug: string): Promise<ProductDTO> {
    const product = await this.database.products.findOne({ slug, isActive: true })
    if (!product) throw Errors.productNotFound()
    return toProductDTO(product)
  }

  categories(): Promise<CategoryDTO[]> {
    return this.database.products.aggregate<CategoryDTO>([
      { $match: { isActive: true } },
      { $group: { _id: '$category', productCount: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, name: '$_id', productCount: 1 } },
    ]).toArray()
  }
}
