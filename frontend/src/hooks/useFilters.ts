import { useSearchParams } from 'react-router'
import { readPageNumber } from '../lib/address.ts'

/** Reads and changes the filters in the address. A new filter starts at the first page again. */
export function useFilters(): { get: (name: string) => string; page: number; set: (values: Record<string, string>) => void } {
  const [params, setParams] = useSearchParams()
  return {
    get: (name) => params.get(name) ?? '',
    page: readPageNumber(params.get('page') ?? ''),
    set: (values) => {
      const next = new URLSearchParams(params)
      next.delete('page')
      for (const [name, value] of Object.entries(values)) {
        if (value) next.set(name, value)
        else next.delete(name)
      }
      setParams(next, { replace: true })
    },
  }
}
