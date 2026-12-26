import { api, loginDTO } from '@webshop/shared'
import { LogIn } from 'lucide-react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { call } from '../api/client.ts'
import { useSessionActions, useUser } from '../api/queries.ts'
import { readNextPage, readPayment, withNext } from '../lib/nextPage.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote, Note, TextLink } from '../ui/controls.tsx'
import { PasswordField, TextField } from '../ui/fields.tsx'
import { AuthPage } from './AuthPage.tsx'

const PAYMENT_NOTES = {
  sent: 'Your payment was sent, but your session ended. Please do not pay again. Sign in to see your order.',
  unknown: 'Your session ended before we could find out whether your payment arrived. Sign in to see it, and do not pay again before that.',
}

export function Component() {
  const [params] = useSearchParams()
  const { state } = useLocation() as { state: { hasSessionEnded?: boolean } | null }
  const payment = readPayment(params)
  const { setUser } = useSessionActions()
  const form = useForm(loginDTO, { email: '', password: '' }, async (body) => setUser(await call(api.account.login, { body })))
  // Also the way on after signing in.
  if (useUser()) return <Navigate to={readNextPage(params)} replace />
  return (
    <AuthPage title="Sign in" icon={LogIn} below={<>New here? <TextLink to={withNext('/register', params)} replace>Create an account</TextLink></>}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        {payment
          ? <Note>{PAYMENT_NOTES[payment]}</Note>
          : state?.hasSessionEnded && <Note>Your session ended. Please sign in again.</Note>}
        <TextField {...form.field('email')} label="Email" type="email" autoComplete="username" />
        <PasswordField {...form.field('password')} label="Password" autoComplete="current-password" />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Sign in</Button>
        <p className="text-sm"><TextLink to="/forgot-password">Forgot your password?</TextLink></p>
      </form>
    </AuthPage>
  )
}
