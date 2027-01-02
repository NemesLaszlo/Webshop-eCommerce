import type { ObjectId } from 'mongodb'

/** Goes on after an error, because one file that is locked must not keep all others from being deleted. Throws at the end when some are left. */
export async function deleteEach<T extends { _id: ObjectId }>(name: string, documents: AsyncIterable<T>, remove: (document: T) => Promise<unknown>): Promise<void> {
  const failures: { id: ObjectId; error: unknown }[] = []
  for await (const document of documents) {
    try {
      await remove(document)
    } catch (error) {
      failures.push({ id: document._id, error })
    }
  }
  const [first] = failures
  if (first) throw new Error(`${name} that could not be deleted: ${failures.length}. The first one: ${first.id.toHexString()}`, { cause: first.error })
}
