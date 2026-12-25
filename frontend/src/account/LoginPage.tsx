import { api, loginDTO } from '@webshop/shared'
import { Navigate, useSearchParams } from 'react-router'
import { call } from '../api/client.ts'
import { useSession, useUser } from '../api/queries.ts'
import { readNextPage } from '../lib/nextPage.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote, TextLink } from '../ui/controls.tsx'
import { PasswordField, TextField } from '../ui/fields.tsx'
import { AuthPage } from './AuthPage.tsx'
import { withNext } from './withNext.ts'

export function Component() {
  const [params] = useSearchParams()
  const { setUser } = useSession()
  const form = useForm(loginDTO, { email: '', password: '' }, async (body) => setUser(await call(api.account.login, { body })))
  // Also the way on after signing in.
  if (useUser()) return <Navigate to={readNextPage(params)} replace />
  return (
    <AuthPage title="Sign in" below={<>New here? <TextLink to={withNext('/register', params)} replace>Create an account</TextLink></>}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <TextField {...form.field('email')} label="Email" type="email" autoComplete="username" maxLength={254} />
        <PasswordField {...form.field('password')} label="Password" autoComplete="current-password" maxLength={200} />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Sign in</Button>
        <p className="text-sm"><TextLink to="/forgot-password">Forgot your password?</TextLink></p>
      </form>
    </AuthPage>
  )
}
