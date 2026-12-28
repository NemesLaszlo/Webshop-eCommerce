import { api, registerDTO, toDurationText } from '@webshop/shared'
import { Mail } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { call } from '../../api/client.ts'
import { useConfig, useUser } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { count } from '../../lib/format.ts'
import { readNextPage, withNext } from '../../lib/nextPage.ts'
import { Button, ErrorNote, Notice, TextLink } from '../../ui/controls.tsx'
import { TextField } from '../../ui/fields.tsx'
import { AuthPage } from '../components/AuthPage.tsx'

export function Component() {
  const { emailLinkMinutes, mailboxLimit } = useConfig()
  const [params] = useSearchParams()
  const [sentTo, setSentTo] = useState('')
  const form = useForm(registerDTO, { email: '' }, async (body) => {
    await call(api.account.register, { body })
    setSentTo(body.email)
  })
  // Also the way on when the link was opened in another tab: this one notices it when somebody comes back.
  if (useUser()) return <Navigate to={readNextPage(params)} replace />
  const signIn = withNext('/login', params)
  return (
    <AuthPage
      title="Create an account"
      below={sentTo
        ? <>Opened the link on another device or in your mail app? <TextLink to={signIn} replace>Sign in here to go on</TextLink></>
        : <>Already a customer? <TextLink to={signIn} replace>Sign in</TextLink></>}
    >
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <p className="text-sm">We send you a link. Open it to choose a name and a password.</p>
        <TextField {...form.field('email')} label="Email" type="email" autoComplete="username" />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" look={sentTo ? 'plain' : 'primary'} className="w-full" isBusy={form.isBusy}>{sentTo ? 'Send again' : 'Send link'}</Button>
      </form>
      {/* The same words for every address, also when nothing was sent, or anybody could find out who shops here. */}
      <div role="status">
        {sentTo && !form.isBusy && !form.error && (
          <Notice look={{ tone: 'green', icon: Mail }} className="mt-4">
            <p>Look for our email in the mailbox of <strong>{sentTo}</strong>. The link in it works for {toDurationText(emailLinkMinutes)}.</p>
            <p className="mt-2">
              Not there? Look in the spam folder, or correct the address and send it again. One address gets at most {count(mailboxLimit.count, 'email')} in{' '}
              {toDurationText(mailboxLimit.minutes)}.
            </p>
          </Notice>
        )}
      </div>
    </AuthPage>
  )
}
