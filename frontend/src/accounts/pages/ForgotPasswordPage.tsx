import { api, requestPasswordResetDTO, toDurationText } from '@webshop/shared'
import { useState } from 'react'
import { call } from '../../api/client.ts'
import { useConfig } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { Button, ErrorNote, TextLink } from '../../ui/controls.tsx'
import { TextField } from '../../ui/fields.tsx'
import { AuthPage } from '../components/AuthPage.tsx'

export function Component() {
  const { resetLinkMinutes } = useConfig()
  const [sentTo, setSentTo] = useState('')
  const form = useForm(requestPasswordResetDTO, { email: '' }, async (body) => {
    await call(api.account.requestPasswordReset, { body })
    setSentTo(body.email)
  })
  return (
    <AuthPage title="Forgot your password?" below={<TextLink to="/login">Back to sign in</TextLink>}>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <p className="text-sm">We send you a link to set a new one.</p>
        <TextField {...form.field('email')} label="Email" type="email" autoComplete="username" />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Send link</Button>
        {/* The same words whether there is an account or not, or anybody could find out who shops here. */}
        <p role="status" className="text-sm [overflow-wrap:anywhere] empty:hidden">
          {sentTo && !form.isBusy && !form.error &&
            `If there is an account for ${sentTo}, the link is on its way. It works for ${toDurationText(resetLinkMinutes)}. Look in the spam folder too.`}
        </p>
      </form>
    </AuthPage>
  )
}
