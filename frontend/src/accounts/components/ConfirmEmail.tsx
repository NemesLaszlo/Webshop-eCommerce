import { useMutation } from '@tanstack/react-query'
import { api, confirmEmailDTO } from '@webshop/shared'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { call, hasCode } from '../../api/client.ts'
import { useSessionActions, useUser } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { cart } from '../../lib/cart.ts'
import { focusMain } from '../../lib/focus.ts'
import { placeError } from '../../lib/serverErrors.ts'
import { Button, ButtonLink, ErrorNote } from '../../ui/controls.tsx'
import { PasswordField } from '../../ui/fields.tsx'
import { AuthPage } from './AuthPage.tsx'
import { EmailLink } from './EmailLink.tsx'

export function ConfirmEmail({ token }: { token: string }) {
  const [newEmail, setNewEmail] = useState('')
  if (newEmail) {
    return (
      <AuthPage title="Your email address was changed">
        <div role="alert" className="space-y-4 text-sm">
          <p className="[overflow-wrap:anywhere]">Your account now has the address {newEmail}. Use it to sign in from now on.</p>
          <WayToAccount email={newEmail} />
        </div>
      </AuthPage>
    )
  }
  return (
    <AuthPage title="Confirm your new email address">
      <EmailLink token={token} isNew={false}>
        {(email, onDead) => <PasswordForLink token={token} email={email} onDead={onDead} onDone={() => setNewEmail(email)} />}
      </EmailLink>
    </AuthPage>
  )
}

/** The link may have been opened where nobody is signed in, or somebody else. */
function WayToAccount({ email }: { email: string }) {
  const user = useUser()
  const { setUser } = useSessionActions()
  const navigate = useNavigate()
  const signOut = useMutation({
    mutationFn: () => call(api.account.logout, {}),
    onSuccess: async () => {
      // As on the page of the account: the cart belongs to whoever was signed in.
      cart.clear()
      // First, because the page to sign in sends everybody on who is signed in.
      await setUser(null)
      void navigate('/login')
    },
  })
  if (!user) return <ButtonLink to="/login" look="primary" className="w-full">Sign in</ButtonLink>
  if (user.email === email) return <ButtonLink to="/account" look="primary" className="w-full">Go to your account</ButtonLink>
  return (
    <>
      <p className="[overflow-wrap:anywhere]">On this device, {user.email} is signed in. To use your account here, sign out first. This also empties the cart.</p>
      <ErrorNote>{signOut.error?.message}</ErrorNote>
      <Button look="primary" className="w-full" isBusy={signOut.isPending} onClick={() => signOut.mutate()}>Sign out and sign in again</Button>
    </>
  )
}

function PasswordForLink({ token, email, onDead, onDone }: { token: string; email: string; onDead: () => void; onDone: () => void }) {
  const { reload } = useSessionActions()
  const form = useForm(confirmEmailDTO, { token, password: '' }, async (body) => {
    try {
      await call(api.account.confirmEmail, { body }).catch(placeError({ 'account.wrong_password': 'password' }))
    } catch (error) {
      if (!hasCode(error, 'account.email_link_invalid')) throw error
      return onDead()
    }
    // First, because the next page compares the new address with that of whoever is signed in.
    await reload()
    onDone()
    focusMain()
  })
  return (
    <form noValidate onSubmit={form.submit} className="space-y-4">
      <p className="text-sm [overflow-wrap:anywhere]">Enter the password of your account to change its address to <strong>{email}</strong>.</p>
      <PasswordField {...form.field('password')} label="Your password" autoComplete="current-password" />
      <ErrorNote>{form.error}</ErrorNote>
      <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Confirm</Button>
    </form>
  )
}
