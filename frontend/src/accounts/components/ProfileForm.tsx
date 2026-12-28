import { api, updateProfileDTO, type ProfileDTO } from '@webshop/shared'
import { Mail } from 'lucide-react'
import { useState } from 'react'
import { ApiError, call } from '../../api/client.ts'
import { useSessionActions } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { placeError } from '../../lib/serverErrors.ts'
import { Button, ErrorNote, Notice } from '../../ui/controls.tsx'
import { PasswordField, TextField } from '../../ui/fields.tsx'

export function ProfileForm({ user }: { user: ProfileDTO }) {
  const { updateUser, reload } = useSessionActions()
  /** What the account had after saving, and the new address that waits for its link. */
  const [saved, setSaved] = useState<{ email: string; waiting: string | null }>()
  const form = useForm(updateProfileDTO, { name: user.name, email: user.email, password: '' }, async ({ password, ...profile }, set) => {
    setSaved(undefined)
    const isNewEmail = profile.email !== user.email
    const body = { ...profile, ...(isNewEmail && password && { password }) }
    const account = await call(api.account.updateProfile, { body }).catch(placeError({ 'account.wrong_password': 'password' }))
      .catch(async (error: unknown) => {
        if (!(error instanceof ApiError && error.fields.password)) throw error
        // What is wrong stands at the field.
        if (isNewEmail) throw new ApiError(error.code, '', error.fields)
        // A new address was confirmed somewhere else, and this page still sent the old one. With the password, that would change it back.
        await reload()
        throw new ApiError(error.code, 'The email address of your account has changed. Please check it and save again.')
      })
    await updateUser(account)
    set({ name: account.name, email: account.email, password: '' })
    setSaved({ email: account.email, waiting: profile.email === account.email ? null : profile.email })
  })
  const typedEmail = form.values.email.trim().toLowerCase()

  // The link is often opened in another tab. The field follows, unless somebody has typed something else.
  const [knownEmail, setKnownEmail] = useState(user.email)
  if (knownEmail !== user.email) {
    setKnownEmail(user.email)
    if (typedEmail === knownEmail) form.set({ email: user.email })
  }

  // What was said about an address is over when the account has another one.
  const shown = !form.isBusy && saved?.email === user.email ? saved : undefined
  return (
    <form noValidate onSubmit={form.submit} className="space-y-4">
      <TextField {...form.field('name')} label="Name" autoComplete="name" />
      <TextField {...form.field('email')} label="Email" type="email" autoComplete="email" />
      {/* The server asks for it, because the email address is the way back into the account. */}
      {typedEmail !== user.email && (
        <PasswordField
          {...form.field('password')} value={form.values.password} label="Your password" hint="Needed to change the email address." autoComplete="current-password"
        />
      )}
      <ErrorNote>{form.error}</ErrorNote>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" isBusy={form.isBusy}>Save</Button>
        <div role="status" className="text-sm text-muted">
          {shown && (shown.waiting
            ? <Notice look={{ tone: 'blue', icon: Mail }}>We sent a link to {shown.waiting}. Until you open it, your address stays {shown.email}.</Notice>
            : 'Saved.')}
        </div>
      </div>
    </form>
  )
}
