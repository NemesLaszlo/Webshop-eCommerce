import { useQuery } from '@tanstack/react-query'
import { api, type ReviewDTO } from '@webshop/shared'
import { MessageSquareText } from 'lucide-react'
import { useState } from 'react'
import { call, hasCode } from '../../../api/client.ts'
import { readPage, useRefresh } from '../../../api/queries.ts'
import { useFilters } from '../../../hooks/useFilters.ts'
import { useListStart } from '../../../lib/focus.ts'
import { formatDate } from '../../../lib/format.ts'
import { ConfirmDialog } from '../../../ui/ConfirmDialog.tsx'
import { Button } from '../../../ui/controls.tsx'
import { Loaded, Pagination, PastTheEnd, Section } from '../../../ui/page.tsx'

/** The reviews of a product, for an admin who has to remove one. */
export function ProductReviews({ productId }: { productId: string }) {
  const { page, set } = useFilters()
  const start = useListStart<HTMLHeadingElement>(page)
  const reviews = useQuery(readPage(api.admin.reviews, { params: { id: productId }, query: { page, pageSize: 5 } }))
  const refresh = useRefresh()
  const [removing, setRemoving] = useState<ReviewDTO>()

  const remove = async (review: ReviewDTO) => {
    await call(api.admin.deleteReview, { params: { id: review.id } }).catch((error: unknown) => {
      // Somebody else removed it already.
      if (!hasCode(error, 'review.not_found')) throw error
    })
    // It was the last one on this page.
    if (page > 1 && reviews.data?.items.length === 1) set({})
    await refresh(api.admin.reviews, api.catalog.reviews, api.catalog.product, api.catalog.products, api.admin.product, api.admin.products)
    setRemoving(undefined)
    // The button that opened the dialog went away with the review.
    requestAnimationFrame(() => start.current?.focus())
  }
  return (
    <Section title="Reviews" icon={MessageSquareText} headingRef={start}>
      <Loaded query={reviews}>
        {(result) => (
          <>
            {result.totalCount === 0 && <p className="text-sm text-muted">No reviews yet.</p>}
            {result.items.length === 0 && result.totalCount > 0 && <PastTheEnd onFirst={() => set({})} />}
            <ul className="divide-y divide-line">
              {result.items.map((review) => (
                <li key={review.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 text-sm first:pt-0">
                  <div className="min-w-0 flex-[1_1_14rem]">
                    <p className="[overflow-wrap:anywhere]"><span className="font-medium">{review.rating} of 5 stars</span> <span className="text-muted">{review.author}, {formatDate(review.updatedAt)}</span></p>
                    {review.comment && <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{review.comment}</p>}
                  </div>
                  <Button aria-label={`Remove the review of ${review.author}`} onClick={() => setRemoving(review)}>Remove</Button>
                </li>
              ))}
            </ul>
            <Pagination page={result} keepsScroll />
          </>
        )}
      </Loaded>
      {removing && (
        <ConfirmDialog title="Remove this review?" action="Remove" look="danger" onConfirm={() => remove(removing)} onClose={() => setRemoving(undefined)}>
          <p>The review of {removing.author} is deleted, and the rating of the product changes. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </Section>
  )
}
