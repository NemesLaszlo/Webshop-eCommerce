import { api, MIN_PASSWORD_LENGTH, resetPasswordDTO } from '@webshop/shared'
import { useState } from 'react'
import { call, hasCode } from '../../api/client.ts'
import { useSessionActions } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { Button, ButtonLink, ErrorNote } from '../../ui/controls.tsx'
import { PasswordField } from '../../ui/fields.tsx'
import { NewLink } from './NewLink.tsx'

export function NewPassword({ token }: { token: string }) {
  const { setUser } = useSessionActions()
  const [state, setState] = useState<'open' | 'done' | 'invalid'>('open')
  const form = useForm(resetPasswordDTO, { token, newPassword: '' }, async (body) => {
    try {
      await call(api.account.resetPassword, { body })
    } catch (error) {
      if (!hasCode(error, 'account.reset_link_invalid')) throw error
      return setState('invalid')
    }
    // The server signed out every device, also this one.
    await setUser(null)
    setState('done')
  })
  if (state === 'invalid') return <div role="alert"><NewLink text="This link was used already or is too old." /></div>
  if (state === 'done') {
    return (
      <div role="alert" className="space-y-4 text-sm">
        <p>Your new password is set. You were signed out on all devices.</p>
        <ButtonLink to="/login" look="primary" className="w-full">Sign in</ButtonLink>
      </div>
    )
  }
  return (
    <form noValidate onSubmit={form.submit} className="space-y-4">
      <PasswordField {...form.field('newPassword')} label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`} autoComplete="new-password" />
      <ErrorNote>{form.error}</ErrorNote>
      <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy}>Set password</Button>
    </form>
  )
}
