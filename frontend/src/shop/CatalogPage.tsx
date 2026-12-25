import { api } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { readPage } from '../api/queries.ts'
import { useListStart } from '../lib/focus.ts'
import { count } from '../lib/format.ts'
import { useFilters } from '../lib/useFilters.ts'
import { Button } from '../ui/controls.tsx'
import { Empty, Loaded, PageHeading, Pagination } from '../ui/page.tsx'
import { CatalogFilters } from './CatalogFilters.tsx'
import { NO_FILTERS, readFilters } from './readFilters.ts'
import { ProductCard } from './ProductCard.tsx'

export function Component() {
  const { get, page, set } = useFilters()
  const filters = readFilters(get)
  const products = useQuery(readPage(api.catalog.products, { query: { ...filters, page } }))
  const start = useListStart<HTMLElement>(page)
  const isFiltered = Object.keys(NO_FILTERS).some((name) => get(name))
  // An old answer without products belongs to the filters that were just cleared.
  const isNothingFound = isFiltered || products.isPlaceholderData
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
                {isFiltered && result.items.length > 0 && <Button look="quiet" onClick={clear}>Clear filters</Button>}
              </div>
              {result.items.length > 0 && (
                <ul
                  aria-busy={products.isPlaceholderData}
                  className={`grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 ${products.isPlaceholderData ? 'opacity-60 transition-opacity delay-200' : ''}`}
                >
                  {result.items.map((product, i) => <li key={product.id} className="flex"><ProductCard product={product} isFirst={i < 4} /></li>)}
                </ul>
              )}
              {result.items.length === 0 && (result.totalCount > 0
                ? <Empty title="There are not that many pages"><Button onClick={() => set({})}>To the first page</Button></Empty>
                : isNothingFound
                  ? <Empty title="Nothing found" text="Try another word or fewer filters."><Button onClick={clear}>Clear filters</Button></Empty>
                  : <Empty title="No products yet" text="Please come back later." />)}
              {result.items.length > 0 && <Pagination page={result} />}
            </>
          )}
        </Loaded>
      </section>
    </>
  )
}
