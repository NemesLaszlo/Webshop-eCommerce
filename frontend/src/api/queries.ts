import { api, type Endpoint, type ProfileDTO, type RequestOf, type ResponseOf, type ShopConfigDTO } from '@webshop/shared'
import { keepPreviousData, QueryClient, queryOptions, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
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

export const configQuery = { ...read(api.shop.config, {}), staleTime: Infinity }
export const sessionQuery = { ...read(api.account.session, {}), staleTime: 5 * 60_000 }

/** Both are loaded before the first page is shown. */
export const useConfig = (): ShopConfigDTO => useSuspenseQuery(configQuery).data
export const useUser = (): ProfileDTO | null => useSuspenseQuery(sessionQuery).data.user

export function useSession() {
  const client = useQueryClient()
  return {
    /** Nothing that one person has loaded may be shown to the next one. */
    setUser: (user: ProfileDTO | null) => {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== api.shop.config.path && query.queryKey[0] !== api.account.session.path })
      client.setQueryData(sessionQuery.queryKey, { user })
    },
    /** For when the server knows more about the account than this page. */
    reload: () => client.invalidateQueries({ queryKey: sessionQuery.queryKey }),
    rename: (user: ProfileDTO) => client.setQueryData(sessionQuery.queryKey, { user }),
  }
}

/** When the session ended on the server, the pages have to know it too. */
export function forgetEndedSession(error: unknown): void {
  if (hasCode(error, 'account.not_signed_in')) queryClient.setQueryData(sessionQuery.queryKey, { user: null })
}
queryClient.getQueryCache().config.onError = forgetEndedSession
queryClient.getMutationCache().config.onError = forgetEndedSession

export const useCategories = () => useQuery(read(api.catalog.categories, {})).data ?? []
