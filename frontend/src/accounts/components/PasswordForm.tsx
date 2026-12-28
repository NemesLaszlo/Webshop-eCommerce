import { api, changePasswordDTO, MIN_PASSWORD_LENGTH } from '@webshop/shared'
import { useState } from 'react'
import { call } from '../../api/client.ts'
import { useForm } from '../../hooks/useForm.ts'
import { placeError } from '../../lib/serverErrors.ts'
import { Button, ErrorNote } from '../../ui/controls.tsx'
import { PasswordField } from '../../ui/fields.tsx'

export function PasswordForm() {
  const [isSaved, setSaved] = useState(false)
  const form = useForm(changePasswordDTO, { currentPassword: '', newPassword: '' }, async (body, set) => {
    setSaved(false)
    await call(api.account.changePassword, { body }).catch(placeError({ 'account.wrong_password': 'currentPassword' }))
    set({ currentPassword: '', newPassword: '' })
    setSaved(true)
  })
  return (
    <form noValidate onSubmit={form.submit} className="space-y-4">
      <PasswordField {...form.field('currentPassword')} label="Current password" autoComplete="current-password" />
      <PasswordField {...form.field('newPassword')} label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters. All other devices are signed out.`} autoComplete="new-password" />
      <ErrorNote>{form.error}</ErrorNote>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" isBusy={form.isBusy}>Change password</Button>
        <p role="status" className="text-sm text-muted">{isSaved && !form.isBusy && 'Your password is changed. All other devices are signed out.'}</p>
      </div>
    </form>
  )
}
