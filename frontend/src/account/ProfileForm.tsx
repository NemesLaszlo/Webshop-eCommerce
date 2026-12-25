import { api, updateProfileDTO, type ProfileDTO } from '@webshop/shared'
import { useState } from 'react'
import { ApiError, call } from '../api/client.ts'
import { useSession } from '../api/queries.ts'
import { placeError } from '../lib/placeError.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { PasswordField, TextField } from '../ui/fields.tsx'

export function ProfileForm({ user }: { user: ProfileDTO }) {
  const { rename, reload } = useSession()
  const [isSaved, setSaved] = useState(false)
  const form = useForm(updateProfileDTO, { name: user.name, email: user.email, password: '' }, async ({ password, ...profile }, set) => {
    setSaved(false)
    const body = { ...profile, ...(profile.email !== user.email && password && { password }) }
    const saved = await call(api.account.updateProfile, { body }).catch(placeError({ 'account.email_taken': 'email', 'account.wrong_password': 'password' }))
      .catch(async (error: unknown) => {
        if (!(error instanceof ApiError && error.fields.password)) throw error
        // When the address was changed in another tab, this page does not know yet that it needs the password, and shows no field for it.
        await reload()
        // What is wrong stands at the field.
        throw new ApiError(error.code, '', error.fields)
      })
    rename(saved)
    set({ name: saved.name, email: saved.email, password: '' })
    setSaved(true)
  })
  // The server asks for it, because the email address is the way back into the account.
  const needsPassword = form.values.email.trim().toLowerCase() !== user.email
  return (
    <form noValidate onSubmit={form.submit} className="space-y-4">
      <TextField {...form.field('name')} label="Name" autoComplete="name" maxLength={100} />
      <TextField {...form.field('email')} label="Email" type="email" autoComplete="email" maxLength={254} />
      {needsPassword && (
        <PasswordField
          {...form.field('password')} value={form.values.password} label="Your password" hint="Needed to change the email address." autoComplete="current-password" maxLength={200}
        />
      )}
      <ErrorNote>{form.error}</ErrorNote>
      <div className="flex items-center gap-3">
        <Button type="submit" isBusy={form.isBusy}>Save</Button>
        <p role="status" className="text-sm text-muted">{isSaved && !form.isBusy && 'Saved.'}</p>
      </div>
    </form>
  )
}
