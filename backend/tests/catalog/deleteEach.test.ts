import { ObjectId } from 'mongodb'
import { expect, it } from 'vitest'
import { deleteEach } from '../../src/services/catalog/deleteEach.ts'

const documents = [1, 2, 3, 4].map((number) => ({ _id: new ObjectId(), number }))
/** One after the other, like the database. */
async function* find() {
  yield* documents
}

it('goes on after every error, and says how many are left and what was wrong with the first', async () => {
  const deleted: number[] = []
  const run = deleteEach('Things', find(), ({ number }) => {
    if (number % 2 === 0) return Promise.reject(new Error(`Error ${number}`))
    deleted.push(number)
    return Promise.resolve()
  })
  await expect(run).rejects.toMatchObject({
    message: `Things that could not be deleted: 2. The first one: ${documents[1]?._id.toHexString()}`, cause: { message: 'Error 2' },
  })
  expect(deleted).toEqual([1, 3])
})

it('says nothing when all are deleted', async () => {
  await expect(deleteEach('Things', find(), () => Promise.resolve())).resolves.toBeUndefined()
})
