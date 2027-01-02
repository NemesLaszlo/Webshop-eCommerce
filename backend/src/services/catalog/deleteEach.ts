import type { ObjectId } from 'mongodb'

/** Goes on after an error, because one file that is locked must not keep all others from being deleted. Throws at the end when some are left. */
export async function deleteEach<T extends { _id: ObjectId }>(name: string, documents: AsyncIterable<T>, remove: (document: T) => Promise<unknown>): Promise<void> {
  // Not all of them: when the storage is away, every document is one.
  let count = 0
  let first: { id: ObjectId; error: unknown } | undefined
  for await (const document of documents) {
    try {
      await remove(document)
    } catch (error) {
      count++
      first ??= { id: document._id, error }
    }
  }
  if (first) throw new Error(`${name} that could not be deleted: ${count}. The first one: ${first.id.toHexString()}`, { cause: first.error })
}
