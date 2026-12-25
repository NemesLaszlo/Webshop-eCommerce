import type { UseQueryResult } from '@tanstack/react-query'
import type { PageDTO } from '@webshop/shared'
import type { ReactNode } from 'react'
import { count } from '../lib/format.ts'
import { Button } from '../ui/controls.tsx'
import { Empty, Loaded, Pagination } from '../ui/page.tsx'

/** A list with pages: how many there are, the list itself, and what to do when nothing is in it. */
export function Listing<T>({ query, one, isFiltered, onReset, children }: {
  query: UseQueryResult<PageDTO<T>>
  /** What one entry is called. */
  one: string
  isFiltered: boolean
  /** Removes the filters and goes to the first page. */
  onReset: () => void
  children: (items: T[]) => ReactNode
}) {
  return (
    <Loaded query={query}>
      {(page) => (
        <div aria-busy={query.isPlaceholderData} className={query.isPlaceholderData ? 'opacity-60 transition-opacity delay-200' : ''}>
          <p role="status" className="mb-2 text-sm text-muted">{count(page.totalCount, one)}</p>
          {page.items.length > 0 && children(page.items)}
          {page.items.length === 0 && page.totalCount > 0 && (
            <Empty title="This page is empty"><Button onClick={onReset}>To the first page</Button></Empty>
          )}
          {page.totalCount === 0 && (isFiltered
            ? <Empty title={`No ${one} matches`} text="Try another search, or remove the filters."><Button onClick={onReset}>Remove the filters</Button></Empty>
            : <Empty title={`There is no ${one} yet`} />)}
          {page.items.length > 0 && <Pagination page={page} />}
        </div>
      )}
    </Loaded>
  )
}
