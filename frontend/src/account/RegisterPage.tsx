import { api, MIN_PASSWORD_LENGTH, registerDTO } from '@webshop/shared'
import { UserPlus } from 'lucide-react'
import { Navigate, useSearchParams } from 'react-router'
import { call } from '../api/client.ts'
import { useSessionActions, useUser } from '../api/queries.ts'
import { readNextPage, withNext } from '../lib/nextPage.ts'
import { placeError } from '../lib/serverErrors.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote, TextLink } from '../ui/controls.tsx'
import { PasswordField, TextField } from '../ui/fields.tsx'
import { AuthPage } from './AuthPage.tsx'

export function Component() {
  const [params] = useSearchParams()
  const { setUser } = useSessionActions()
  const form = useForm(registerDTO, { name: '', email: '', password: '' }, async (body) =>
    setUser(await call(api.account.register, { body }).catch(placeError({ 'account.email_taken': 'email' }))))
  if (useUser()) return <Navigate to={readNextPage(params)} replace />
  return (
    <AuthPage title="Create an account" icon={UserPlus} below={<>Already a customer? <TextLink to={withNext('/login', params)} replace>Sign in</TextLink></>}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <TextField {...form.field('name')} label="Name" autoComplete="name" />
        <TextField {...form.field('email')} label="Email" type="email" autoComplete="username" />
        <PasswordField {...form.field('password')} label="Password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`} autoComplete="new-password" />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Create account</Button>
      </form>
    </AuthPage>
  )
}
