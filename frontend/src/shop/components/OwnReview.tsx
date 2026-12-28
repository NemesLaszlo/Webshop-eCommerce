import { api, saveReviewDTO, type ReviewDTO } from '@webshop/shared'
import { useState } from 'react'
import { call } from '../../api/client.ts'
import { useRefresh } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { Button, ErrorNote } from '../../ui/controls.tsx'
import { TextArea } from '../../ui/fields.tsx'
import { CARD, HEADING } from '../../ui/styles.ts'
import { StarChoice } from './Stars.tsx'

/** Writes or changes the review of the customer. */
export function OwnReview({ productId, review }: { productId: string; review: ReviewDTO | null }) {
  const refresh = useRefresh()
  const [isSaved, setSaved] = useState(false)
  // Zero stars is "not chosen yet", which the schema refuses.
  const form = useForm(saveReviewDTO, { rating: review?.rating ?? 0, comment: review?.comment ?? '' }, async (body) => {
    setSaved(false)
    await call(api.catalog.saveReview, { params: { id: productId }, body })
    setSaved(true)
    void refresh(api.catalog.reviews, api.catalog.ownReview, api.catalog.product, api.catalog.products)
  })
  const { values } = form
  const [shown, setShown] = useState(review)
  // Changed in another tab. What somebody is typing here stays.
  if (shown?.updatedAt !== review?.updatedAt) {
    setShown(review)
    if (values.rating === (shown?.rating ?? 0) && values.comment?.trim() === (shown?.comment ?? '')) form.set({ rating: review?.rating ?? 0, comment: review?.comment ?? '' })
  }
  const comment = form.field('comment')
  return (
    <form noValidate onSubmit={form.submit} className={`${CARD} mt-4 space-y-4 p-4`}>
      <h3 className={HEADING}>{review ? 'Your review' : 'Write a review'}</h3>
      <StarChoice {...form.field('rating')} />
      <TextArea {...comment} value={comment.value ?? ''} label="Comment (optional)" />
      <ErrorNote>{form.error}</ErrorNote>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" isBusy={form.isBusy}>{review ? 'Save changes' : 'Send review'}</Button>
        <p role="status" className="text-sm text-muted">{isSaved && !form.isBusy && 'Your review is saved.'}</p>
      </div>
    </form>
  )
}
