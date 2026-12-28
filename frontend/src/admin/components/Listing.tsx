import type { UseQueryResult } from '@tanstack/react-query'
import type { PageDTO } from '@webshop/shared'
import { PackageOpen, SearchX } from 'lucide-react'
import type { ReactNode } from 'react'
import { count } from '../../lib/format.ts'
import { Button } from '../../ui/controls.tsx'
import { Empty, Loaded, Pagination, PastTheEnd } from '../../ui/page.tsx'
import { whenOld } from '../../ui/styles.ts'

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
        <div aria-busy={query.isPlaceholderData} className={whenOld(query.isPlaceholderData)}>
          <p role="status" className="mb-2 text-sm text-muted">{count(page.totalCount, one)}</p>
          {page.items.length > 0 && children(page.items)}
          {page.items.length === 0 && page.totalCount > 0 && <PastTheEnd onFirst={onReset} />}
          {/* An old answer without entries belongs to the filters that were just cleared. */}
          {page.totalCount === 0 && (isFiltered || query.isPlaceholderData
            ? <Empty icon={SearchX} tone="amber" title={`No ${one} matches`} text="Try another search, or clear the filters."><Button onClick={onReset}>Clear filters</Button></Empty>
            : <Empty icon={PackageOpen} title={`There is no ${one} yet`} />)}
          {page.items.length > 0 && <Pagination page={page} />}
        </div>
      )}
    </Loaded>
  )
}
