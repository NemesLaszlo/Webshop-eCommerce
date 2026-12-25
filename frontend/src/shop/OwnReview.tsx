import { api, saveReviewDTO, type ReviewDTO } from '@webshop/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { call } from '../api/client.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { TextArea } from '../ui/fields.tsx'
import { CARD } from '../ui/styles.ts'
import { StarChoice } from './Stars.tsx'

/** Writes or changes the review of the customer. */
export function OwnReview({ productId, review }: { productId: string; review: ReviewDTO | null }) {
  const client = useQueryClient()
  const [isSaved, setSaved] = useState(false)
  // Zero stars is "not chosen yet", which the schema refuses.
  const form = useForm(saveReviewDTO, { rating: review?.rating ?? 0, comment: review?.comment ?? '' }, async (body) => {
    setSaved(false)
    await call(api.catalog.saveReview, { params: { id: productId }, body })
    setSaved(true)
    for (const { path } of [api.catalog.reviews, api.catalog.ownReview, api.catalog.product, api.catalog.products]) void client.invalidateQueries({ queryKey: [path] })
  })
  const comment = form.field('comment')
  return (
    <form noValidate onSubmit={form.submit} className={`${CARD} mt-4 space-y-4 p-4`}>
      <h3 className="font-medium">{review ? 'Your review' : 'Write a review'}</h3>
      <StarChoice {...form.field('rating')} />
      <TextArea {...comment} value={comment.value ?? ''} label="Comment (optional)" maxLength={2000} />
      <ErrorNote>{form.error}</ErrorNote>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" isBusy={form.isBusy}>{review ? 'Save changes' : 'Send review'}</Button>
        <p role="status" className="text-sm text-muted">{isSaved && !form.isBusy && 'Your review is saved.'}</p>
      </div>
    </form>
  )
}
