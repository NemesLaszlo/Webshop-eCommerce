import type { PageDTO } from '@webshop/contracts'
import type { Collection, Document, Filter, Sort, WithId } from 'mongodb'

/** One page of a list. The sort must end with `_id`, or documents with equal values could show up on two pages. */
export async function findPage<T extends Document, R>(
  collection: Collection<T>, filter: Filter<T>, sort: Sort, { page, pageSize }: { page: number; pageSize: number }, map: (document: WithId<T>) => R,
): Promise<PageDTO<R>> {
  const [documents, totalCount] = await Promise.all([
    collection.find(filter).sort(sort).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    collection.countDocuments(filter),
  ])
  return { items: documents.map(map), totalCount, page, pageSize }
}
