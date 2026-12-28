import { api } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { read, readPage, useUser } from '../../api/queries.ts'
import { useFilters } from '../../hooks/useFilters.ts'
import { useListStart } from '../../lib/focus.ts'
import { formatDate } from '../../lib/format.ts'
import { Button } from '../../ui/controls.tsx'
import { Loaded, Pagination, PastTheEnd } from '../../ui/page.tsx'
import { OwnReview } from './OwnReview.tsx'
import { Stars } from './Stars.tsx'

const PAGE_SIZE = 5

export function Reviews({ productId }: { productId: string }) {
  const user = useUser()
  const { page, set } = useFilters()
  const start = useListStart<HTMLHeadingElement>(page)
  const reviews = useQuery(readPage(api.catalog.reviews, { params: { id: productId }, query: { page, pageSize: PAGE_SIZE } }))
  const own = useQuery({ ...read(api.catalog.ownReview, { params: { id: productId } }), enabled: user !== null })

  return (
    <section aria-labelledby="reviews" className="mt-12 border-t border-line pt-8 *:max-w-2xl">
      <h2 id="reviews" ref={start} tabIndex={-1} className="scroll-mt-4 font-heading text-2xl font-bold outline-none">Reviews</h2>
      {own.data?.canReview
        ? <OwnReview productId={productId} review={own.data.review} />
        : user && own.isError && !own.data
          ? (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <p>We could not find out whether you can review this product.</p>
              <Button isBusy={own.isFetching} onClick={() => void own.refetch()}>Try again</Button>
            </div>
          )
          : !own.isLoading && <p className="mt-1 text-sm text-muted">Customers who bought this product can review it.</p>}
      <Loaded query={reviews}>
        {(result) => (
          <>
            {result.totalCount === 0 && <p className="mt-6 text-sm">No reviews yet.</p>}
            {result.items.length === 0 && result.totalCount > 0 && <PastTheEnd onFirst={() => set({})} />}
            <ul className="mt-4 divide-y divide-line">
              {result.items.map((review) => (
                <li key={review.id} className="py-4">
                  <Stars value={review.rating} />
                  <p className="mt-1.5 text-sm [overflow-wrap:anywhere]"><span className="font-medium">{review.author}</span> <span className="text-muted">· {formatDate(review.updatedAt)}</span></p>
                  {review.comment && <p className="mt-2 text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{review.comment}</p>}
                </li>
              ))}
            </ul>
            <Pagination page={result} keepsScroll />
          </>
        )}
      </Loaded>
    </section>
  )
}
