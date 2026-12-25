import { api, formatMoney } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { readPage } from '../api/queries.ts'
import { useListStart } from '../lib/focus.ts'
import { count, formatDate } from '../lib/format.ts'
import { useFilters } from '../lib/useFilters.ts'
import { Button, ButtonLink } from '../ui/controls.tsx'
import { Empty, Loaded, PageHeading, Pagination } from '../ui/page.tsx'
import { StatusBadge } from '../ui/shopParts.tsx'
import { CARD } from '../ui/styles.ts'

export function Component() {
  const { page, set } = useFilters()
  const orders = useQuery(readPage(api.orders.list, { query: { page } }))
  const start = useListStart<HTMLElement>(page)
  return (
    <>
      <PageHeading title="Orders" />
      <section ref={start} tabIndex={-1} aria-label="Your orders" className="scroll-mt-4 outline-none">
        <Loaded query={orders}>
          {(result) => result.items.length > 0
            ? (
              <>
                <ul aria-busy={orders.isPlaceholderData} className={`${CARD} divide-y divide-line ${orders.isPlaceholderData ? 'opacity-60 transition-opacity delay-200' : ''}`}>
                  {result.items.map((order) => (
                    <li
                      key={order.id}
                      className="relative grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-sm first:rounded-t-lg last:rounded-b-lg hover:bg-ink/4 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-accent sm:grid-cols-[8rem_1fr_9rem_7rem]"
                    >
                      <Link to={`/orders/${order.id}`} className="font-medium outline-none after:absolute after:inset-0"><span className="sr-only">Order </span>{order.number}</Link>
                      <span className="text-muted max-sm:order-2">{formatDate(order.createdAt)} · {count(order.itemCount, 'item')}</span>
                      <span className="max-sm:order-1 max-sm:text-right"><StatusBadge status={order.status} /></span>
                      <span className="text-right font-medium tabular-nums max-sm:order-3">{formatMoney(order.total, order.currency)}</span>
                    </li>
                  ))}
                </ul>
                <Pagination page={result} />
              </>
            )
            : result.totalCount > 0
              ? <Empty title="There are not that many pages"><Button onClick={() => set({})}>To the first page</Button></Empty>
              : <Empty title="No orders yet"><ButtonLink to="/" look="primary">To the products</ButtonLink></Empty>}
        </Loaded>
      </section>
    </>
  )
}
