import { api, formatMoney } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { Package } from 'lucide-react'
import { Link } from 'react-router'
import { readPage } from '../../api/queries.ts'
import { useFilters } from '../../hooks/useFilters.ts'
import { useListStart } from '../../lib/focus.ts'
import { count, formatDate } from '../../lib/format.ts'
import { ButtonLink } from '../../ui/controls.tsx'
import { Empty, Loaded, PageHeading, Pagination, PastTheEnd } from '../../ui/page.tsx'
import { CARD, LIST_LINK, whenOld } from '../../ui/styles.ts'
import { StatusBadge } from '../../ui/toned.tsx'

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
                <ul aria-busy={orders.isPlaceholderData} className={`${CARD} divide-y divide-line ${whenOld(orders.isPlaceholderData)}`}>
                  {result.items.map((order) => (
                    <li
                      key={order.id}
                      className="relative grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 text-sm transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-accent/6 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-accent sm:grid-cols-[8rem_1fr_12rem_7rem]"
                    >
                      <Link to={`/orders/${order.id}`} className={`${LIST_LINK} outline-none after:absolute after:inset-0`}><span className="sr-only">Order </span>{order.number}</Link>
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
              ? <PastTheEnd onFirst={() => set({})} />
              : <Empty icon={Package} title="No orders yet" text="When you buy something, you can follow it here."><ButtonLink to="/" look="primary">Browse products</ButtonLink></Empty>}
        </Loaded>
      </section>
    </>
  )
}
