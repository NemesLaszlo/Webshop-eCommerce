import { api } from '@webshop/shared'
import { beforeEach, expect, it } from 'vitest'
import { ApiError } from '../../src/api/client.ts'
import { followSession, orderKey, queryClient, read, sessionQuery } from '../../src/api/queries.ts'

const user = { id: '1'.repeat(24), name: 'Anna Kiss', email: 'anna@example.com', role: 'customer' as const }
const productsKey = read(api.catalog.products, { query: {} }).queryKey
const loaded = (key: readonly unknown[]) => queryClient.getQueryData(key) !== undefined
/** Something that takes a moment inside of the client. */
const settle = () => new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  queryClient.clear()
  queryClient.setQueryData<unknown>(orderKey('1'), { number: '100001' })
  queryClient.setQueryData<unknown>(productsKey, { items: [] })
})

const endSession = async () => {
  followSession(new ApiError('account.not_signed_in', 'Please sign in.'))
  await settle()
}

it('forgets what belongs to a person when their session ended, and nothing else', async () => {
  queryClient.setQueryData(sessionQuery.queryKey, { user })
  await endSession()
  expect(queryClient.getQueryData(sessionQuery.queryKey)).toEqual({ user: null })
  expect(loaded(orderKey('1'))).toBe(false)
  expect(loaded(productsKey)).toBe(true)
})

it('does so only once, or what is loaded again would lead to the same error for ever', async () => {
  queryClient.setQueryData(sessionQuery.queryKey, { user: null })
  await endSession()
  expect(loaded(orderKey('1'))).toBe(true)
})
