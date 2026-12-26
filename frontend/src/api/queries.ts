import { api, type Endpoint, type PolicySlug, type ProfileDTO, type RequestOf, type ResponseOf, type ShopConfigDTO } from '@webshop/shared'
import { keepPreviousData, QueryClient, queryOptions, useQuery, useQueryClient, useSuspenseQuery, type DataTag, type QueryKey } from '@tanstack/react-query'
import { ApiError, call, hasCode } from './client.ts'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Without a connection, a request fails at once and the page can say so. The default would wait in silence.
      networkMode: 'always',
      // An answer of the shop stays the same when it is asked again. Only a lost connection is worth a second try.
      retry: (count, error) => count < 2 && (!(error instanceof ApiError) || error.code === 'offline'),
    },
    mutations: { retry: false, networkMode: 'always' },
  },
})

/** The options to read an endpoint. The key is its path with the request, so `['/api/orders']` covers every page of the list. */
export const read = <E extends Endpoint>(endpoint: E, request: RequestOf<E>) =>
  queryOptions<ResponseOf<E>>({ queryKey: [endpoint.path, request], queryFn: ({ signal }) => call(endpoint, request, signal) })

/** The same for a list with pages: the old page stays visible until the new one is there. */
export const readPage = <E extends Endpoint>(endpoint: E, request: RequestOf<E>) => ({ ...read(endpoint, request), placeholderData: keepPreviousData })

/** One order of the customer. */
export const orderKey = (id: string) => read(api.orders.get, { params: { id } }).queryKey

export const configQuery = { ...read(api.shop.config, {}), staleTime: Infinity }

/**
 * Which pages the admins have written: contact, terms and so on. It is loaded once and not refreshed by itself: an order sends the
 * versions that were linked on its page, and with a silent refresh it would send one that the customer never had in front of them.
 */
export const policiesQuery = { ...read(api.pages.list, {}), staleTime: Infinity }

/** What is the same for everybody. All the rest belongs to the person who is signed in. */
const PUBLIC_PATHS = new Set<unknown>(Object.values(api).flatMap((group) => Object.values<Endpoint>(group)).filter(({ access }) => access === 'public').map(({ path }) => path))

/** Nothing that one person has loaded may be shown to the next one. What is needed on the page now is loaded again. */
const forgetPerson = (client: QueryClient) => void client.resetQueries({ predicate: ({ queryKey: [path] }) => !PUBLIC_PATHS.has(path) })

const session = read(api.account.session, {})
export const sessionQuery = queryOptions({
  ...session,
  staleTime: 5 * 60_000,
  // Somebody may have signed in or out in another tab or window.
  refetchOnWindowFocus: 'always',
  queryFn: async ({ client, signal }) => {
    const now = await call(api.account.session, {}, signal)
    const before = client.getQueryData(session.queryKey)
    if (before && before.user?.id !== now.user?.id) forgetPerson(client)
    return now
  },
})

/**
 * Keeps what the server answered to a change, in the place of what was loaded before. A request that is still on its way could
 * bring back the old state, so it is stopped first.
 */
export async function keepAnswer<T>(client: QueryClient, queryKey: DataTag<QueryKey, T, Error>, answer: NoInfer<T>): Promise<void> {
  await client.cancelQueries({ queryKey, exact: true })
  client.setQueryData<unknown>(queryKey, answer)
}

/** Somebody signed in or out. */
async function changeUser(client: QueryClient, user: ProfileDTO | null): Promise<void> {
  await keepAnswer(client, sessionQuery.queryKey, { user })
  forgetPerson(client)
}

/** Both are loaded before the first page is shown. */
export const useConfig = (): ShopConfigDTO => useSuspenseQuery(configQuery).data
export const useUser = (): ProfileDTO | null => useSuspenseQuery(sessionQuery).data.user

/** The version of each page that customers can read. Empty until the list is there, and when it could not be loaded: the shop works without it. */
export function usePolicyVersions(): Partial<Record<PolicySlug, number>> {
  const { data = [] } = useQuery(policiesQuery)
  return Object.fromEntries(data.map(({ slug, version }) => [slug, version]))
}

/** Loads everything again that was read from these endpoints, whatever the filters were. */
export function useRefresh(): (...endpoints: Endpoint[]) => Promise<void> {
  const client = useQueryClient()
  return async (...endpoints) => {
    await Promise.all(endpoints.map(({ path }) => client.invalidateQueries({ queryKey: [path] })))
  }
}

export function useSessionActions() {
  const client = useQueryClient()
  return {
    setUser: (user: ProfileDTO | null) => changeUser(client, user),
    /** For when the server knows more about the account than this page. */
    reload: () => client.invalidateQueries({ queryKey: sessionQuery.queryKey }),
    /** After a change of the name or the email address. */
    updateUser: (user: ProfileDTO) => keepAnswer(client, sessionQuery.queryKey, { user }),
  }
}

/** When an error says that the session is not what the pages think, they have to know it too. */
export function followSession(error: unknown): void {
  // Only the first time: what is asked again after it gets the same error.
  if (hasCode(error, 'account.not_signed_in') && queryClient.getQueryData(sessionQuery.queryKey)?.user) void changeUser(queryClient, null)
  // Another admin took the rights away.
  if (hasCode(error, 'account.not_allowed')) void queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey })
}
queryClient.getQueryCache().config.onError = followSession
queryClient.getMutationCache().config.onError = followSession

export const useCategories = () => useQuery(read(api.catalog.categories, {})).data ?? []
