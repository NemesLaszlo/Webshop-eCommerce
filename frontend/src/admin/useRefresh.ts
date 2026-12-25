import type { Endpoint } from '@webshop/shared'
import { useQueryClient } from '@tanstack/react-query'

/** Loads everything again that was read from these endpoints, whatever the filters were. */
export function useRefresh(): (...endpoints: Endpoint[]) => Promise<void> {
  const client = useQueryClient()
  return async (...endpoints) => {
    await Promise.all(endpoints.map(({ path }) => client.invalidateQueries({ queryKey: [path] })))
  }
}
