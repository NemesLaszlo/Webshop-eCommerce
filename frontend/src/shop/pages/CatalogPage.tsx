import { api } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { PackageOpen, SearchX } from 'lucide-react'
import { readPage } from '../../api/queries.ts'
import { useFilters } from '../../hooks/useFilters.ts'
import { useListStart } from '../../lib/focus.ts'
import { count } from '../../lib/format.ts'
import { Button } from '../../ui/controls.tsx'
import { Empty, Loaded, PageHeading, Pagination, PastTheEnd } from '../../ui/page.tsx'
import { whenOld } from '../../ui/styles.ts'
import { CatalogFilters } from '../components/CatalogFilters.tsx'
import { ProductCard } from '../components/ProductCard.tsx'
import { isFiltered, NO_FILTERS, readFilters } from '../lib/readFilters.ts'

export function Component() {
  const { get, page, set } = useFilters()
  const filters = readFilters(get)
  const products = useQuery(readPage(api.catalog.products, { query: { ...filters, page } }))
  const start = useListStart<HTMLElement>(page)
  const hasFilters = isFiltered(filters)
  // An old answer without products belongs to the filters that were just cleared.
  const isNothingFound = hasFilters || products.isPlaceholderData
  const clear = () => {
    set(NO_FILTERS)
    // The button is gone after this.
    start.current?.focus({ preventScroll: true })
  }

  return (
    <>
      <PageHeading title="Products" />
      <CatalogFilters filters={filters} onChange={set} />
      <section ref={start} tabIndex={-1} aria-label="Results" className="scroll-mt-4 outline-none">
        <Loaded query={products}>
          {(result) => (
            <>
              <div className="mb-4 flex min-h-10 flex-wrap items-center gap-x-2 text-sm">
                <p role="status" className="text-muted">{count(result.totalCount, 'product')}</p>
                {hasFilters && result.items.length > 0 && <Button look="quiet" onClick={clear}>Clear filters</Button>}
              </div>
              {result.items.length > 0 && (
                <ul
                  aria-busy={products.isPlaceholderData}
                  className={`grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 ${whenOld(products.isPlaceholderData)}`}
                >
                  {result.items.map((product, i) => <li key={product.id} className="flex"><ProductCard product={product} isFirst={i < 4} /></li>)}
                </ul>
              )}
              {result.items.length === 0 && (result.totalCount > 0
                ? <PastTheEnd onFirst={() => set({})} />
                : isNothingFound
                  ? <Empty icon={SearchX} tone="amber" title="Nothing found" text="Try another word or fewer filters."><Button onClick={clear}>Clear filters</Button></Empty>
                  : <Empty icon={PackageOpen} title="No products yet" text="Please come back later." />)}
              {result.items.length > 0 && <Pagination page={result} />}
            </>
          )}
        </Loaded>
      </section>
    </>
  )
}
