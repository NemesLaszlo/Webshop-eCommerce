import { api, registerDTO } from '@webshop/shared'
import { Navigate, useSearchParams } from 'react-router'
import { call } from '../api/client.ts'
import { useSession, useUser } from '../api/queries.ts'
import { readNextPage } from '../lib/nextPage.ts'
import { placeError } from '../lib/placeError.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote, TextLink } from '../ui/controls.tsx'
import { PasswordField, TextField } from '../ui/fields.tsx'
import { AuthPage } from './AuthPage.tsx'
import { withNext } from './withNext.ts'

export function Component() {
  const [params] = useSearchParams()
  const { setUser } = useSession()
  const form = useForm(registerDTO, { name: '', email: '', password: '' }, async (body) =>
    setUser(await call(api.account.register, { body }).catch(placeError({ 'account.email_taken': 'email' }))))
  if (useUser()) return <Navigate to={readNextPage(params)} replace />
  return (
    <AuthPage title="Create an account" below={<>Already a customer? <TextLink to={withNext('/login', params)} replace>Sign in</TextLink></>}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <TextField {...form.field('name')} label="Name" autoComplete="name" maxLength={100} />
        <TextField {...form.field('email')} label="Email" type="email" autoComplete="username" maxLength={254} />
        <PasswordField {...form.field('password')} label="Password" hint="At least 10 characters." autoComplete="new-password" maxLength={200} />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Create account</Button>
      </form>
    </AuthPage>
  )
}
