import { api, withdrawByNumberDTO, type ProfileDTO } from '@webshop/shared'
import { Mail } from 'lucide-react'
import { useState } from 'react'
import { call, hasCode } from '../../api/client.ts'
import { useForm } from '../../hooks/useForm.ts'
import { focusMain } from '../../lib/focus.ts'
import { signInPath } from '../../lib/nextPage.ts'
import { Button, ErrorNote, Note, TextLink } from '../../ui/controls.tsx'
import { TextField } from '../../ui/fields.tsx'
import { PageHeading, Section } from '../../ui/page.tsx'
import { WriteToUs } from '../../ui/WriteToUs.tsx'

/** For somebody who is not signed in, or who comes from the footer. It is always about a whole order. */
export function WithdrawForm({ user, orderId, hasSessionEnded = false }: {
  user: ProfileDTO | null
  /** The order that a visitor came for. After signing in, they can confirm it without the form. */
  orderId?: string | undefined
  hasSessionEnded?: boolean
}) {
  const signIn = signInPath({ pathname: orderId ? '/withdraw' : '/orders', search: orderId ? `?order=${orderId}` : '', state: null })
  const [sent, setSent] = useState<{ orderNumber: string; email: string }>()
  const [isStopped, setStopped] = useState(false)
  const form = useForm(withdrawByNumberDTO, { name: user?.name ?? '', orderNumber: '', email: user?.email ?? '' }, async (body) => {
    await call(api.orders.withdrawByNumber, { body }).catch((error: unknown) => {
      setStopped(hasCode(error, 'generic.too_many_requests'))
      throw error
    })
    setSent(body)
    // The button is gone in a moment.
    focusMain()
  })
  const change = () => {
    setSent(undefined)
    focusMain()
  }
  return (
    <>
      <PageHeading title="Withdraw from contract" />
      {/* Always there, because a screen reader only reads what changes inside. */}
      <div role="status">
        {sent && (
          <Section title="Look for our email" icon={Mail} className="space-y-3 text-sm [overflow-wrap:anywhere]">
            {/* The same words whether there is such an order or not, or anybody could find out who ordered here. */}
            <p>
              If we found a paid order with the number {sent.orderNumber} and the address {sent.email}, your withdrawal is recorded, and an email with the date and
              time is on its way to that address.
            </p>
            <p>No email after a few minutes? Look in the spam folder too. If it is not there, we may not have recorded your withdrawal. Check the number and the address and send the form again, or <WriteToUs />.</p>
            <p className="text-muted">If you withdrew from the whole order before and the shop still looks at it, you get no second email.</p>
            <Button onClick={change}>Back to the form</Button>
          </Section>
        )}
      </div>
      {!sent && (
        <>
          {hasSessionEnded && <div className="mb-4"><Note>Your session ended. Sign in again, or use this form.</Note></div>}
          <Section title="Your statement" isTitleHidden>
            <form noValidate onSubmit={form.submit} className="space-y-4">
              <p className="text-sm">
                This form is for a whole order. For single items, {user ? <TextLink to="/orders">open the order</TextLink> : <TextLink to={signIn}>sign in</TextLink>} and use the link there, or <WriteToUs />.
              </p>
              <TextField {...form.field('name')} label="Name" autoComplete="name" />
              <TextField {...form.field('orderNumber')} label="Order number" inputMode="numeric" autoComplete="off" hint="It is in every email about the order." />
              <TextField {...form.field('email')} label="Email" type="email" autoComplete="email" hint="The address of the order. We send the confirmation there." />
              <ErrorNote>
                {form.error && isStopped
                  // Somebody else can have used up the tries for this address, and then waiting alone does not help.
                  ? <>{form.error} Your withdrawal is not recorded yet. You can also {user ? <TextLink to="/orders">open the order</TextLink> : <TextLink to={signIn}>sign in</TextLink>} and withdraw there, or <WriteToUs />.</>
                  : form.error}
              </ErrorNote>
              <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Confirm withdrawal</Button>
            </form>
          </Section>
        </>
      )}
    </>
  )
}
