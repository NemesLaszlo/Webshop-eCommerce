import { api, confirmRegistrationDTO, MIN_PASSWORD_LENGTH } from '@webshop/shared'
import { useId, useState } from 'react'
import { Navigate } from 'react-router'
import { call, hasCode } from '../../api/client.ts'
import { useSessionActions, useUser } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { cart, useCart } from '../../lib/cart.ts'
import { focusMain } from '../../lib/focus.ts'
import { Button, ButtonLink, ErrorNote, Note } from '../../ui/controls.tsx'
import { PasswordField, TextField } from '../../ui/fields.tsx'
import { AuthPage } from './AuthPage.tsx'
import { EmailLink } from './EmailLink.tsx'

export function FinishAccount({ token }: { token: string }) {
  const [next, setNext] = useState<'cart' | 'catalog'>()
  if (next === 'cart') return <Navigate to="/cart" replace />
  if (next === 'catalog') {
    return (
      <AuthPage title="Your account is ready">
        <div role="alert" className="space-y-4 text-sm">
          <p>Your account is ready. If you began on another device or in another browser, sign in there to go on.</p>
          <ButtonLink to="/" look="primary" className="w-full">Browse products</ButtonLink>
        </div>
      </AuthPage>
    )
  }
  return (
    <AuthPage title="Finish your account">
      <EmailLink token={token} isNew>
        {(email, onDead) => <NewAccount token={token} email={email} onDead={onDead} onDone={setNext} />}
      </EmailLink>
    </AuthPage>
  )
}

function NewAccount({ token, email, onDead, onDone }: { token: string; email: string; onDead: () => void; onDone: (next: 'cart' | 'catalog') => void }) {
  const user = useUser()
  const { setUser } = useSessionActions()
  const noteId = useId()
  const hasItems = useCart().length > 0
  const form = useForm(confirmRegistrationDTO, { token, name: '', password: '' }, async (body) => {
    const account = await call(api.account.confirmRegistration, { body }).catch((error: unknown) => {
      if (!hasCode(error, 'account.email_link_invalid')) throw error
    })
    if (!account) return onDead()
    // The cart of a visitor is their own. That of somebody who was signed in here belongs to the other account, as when they sign out.
    if (user) cart.clear()
    onDone(hasItems && !user ? 'cart' : 'catalog')
    focusMain()
    await setUser(account)
  })
  return (
    <form noValidate onSubmit={form.submit} className="space-y-4">
      {/* It is there from the start, so a screen reader says it at the button. */}
      {user && <div id={noteId}><Note>You are signed in as {user.email}. Creating this account signs you out of that one and empties the cart.</Note></div>}
      {/* Password managers save it together with the password. */}
      <TextField name="email" value={email} onChange={() => undefined} error={undefined} label="Email" type="email" autoComplete="username" readOnly />
      <TextField {...form.field('name')} label="Name" autoComplete="name" />
      <PasswordField {...form.field('password')} label="Password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`} autoComplete="new-password" />
      <ErrorNote>{form.error}</ErrorNote>
      <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy} aria-describedby={user ? noteId : undefined}>Create account</Button>
    </form>
  )
}
