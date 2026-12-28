import { ORDER_POLICY_SLUGS, POLICY_TITLES, type PolicySlug } from '@webshop/shared'
import { ConfirmDialog } from '../../../ui/ConfirmDialog.tsx'

/** Says what happens to the page, to the text before and to the orders. */
export function PublishDialog({ slug, isEmpty, hadText, onConfirm, onClose }: {
  slug: PolicySlug
  isEmpty: boolean
  hadText: boolean
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  const title = POLICY_TITLES[slug]
  const keepsVersions = ORDER_POLICY_SLUGS.some((name) => name === slug)
  return (
    <ConfirmDialog
      title={isEmpty ? `Take the page "${title}" away?` : `Publish the page "${title}"?`} action={isEmpty ? 'Take it away' : 'Publish'} look={isEmpty ? 'danger' : 'primary'}
      onConfirm={onConfirm} onClose={onClose}
    >
      <p>{isEmpty ? 'Customers cannot open the page any more, and its links disappear.' : 'Customers read this text from now on.'}</p>
      {keepsVersions && !isEmpty && <p>New orders refer to it, and the email about a paid order contains it.</p>}
      {keepsVersions && <p>Every version stays readable under its number for good{isEmpty ? ', for the orders that refer to it' : '. So write nothing private in it'}.</p>}
      {!keepsVersions && hadText && <p>The text from before is deleted.</p>}
    </ConfirmDialog>
  )
}
