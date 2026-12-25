import { api } from '@webshop/shared'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { call } from '../api/client.ts'
import { useSession, useUser } from '../api/queries.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { PageHeading } from '../ui/page.tsx'
import { AccountSection } from './AccountSection.tsx'
import { DeleteAccount } from './DeleteAccount.tsx'
import { PasswordForm } from './PasswordForm.tsx'
import { ProfileForm } from './ProfileForm.tsx'

export function Component() {
  const user = useUser()
  const { setUser } = useSession()
  const navigate = useNavigate()
  const [isDeleting, setDeleting] = useState(false)
  const leave = async () => {
    // First away from here, or this page would ask to sign in again.
    await navigate('/', { flushSync: true })
    setUser(null)
  }
  const signOut = useMutation({ mutationFn: () => call(api.account.logout, {}), onSuccess: leave })
  if (!user) return null
  return (
    <div className="mx-auto max-w-xl">
      <PageHeading title="Account"><Button isBusy={signOut.isPending} onClick={() => signOut.mutate()}>Sign out</Button></PageHeading>
      <div className="space-y-6">
        <ErrorNote>{signOut.error?.message}</ErrorNote>
        <AccountSection id="profile" title="Name and email"><ProfileForm user={user} /></AccountSection>
        <AccountSection id="password" title="Password"><PasswordForm /></AccountSection>
        <AccountSection id="delete" title="Delete account">
          <p className="mb-4 text-sm">Your name, email address and password are removed. Your orders stay in our books.</p>
          <Button look="danger" onClick={() => setDeleting(true)}>Delete account</Button>
        </AccountSection>
      </div>
      {isDeleting && <DeleteAccount onClose={() => setDeleting(false)} onDeleted={leave} />}
    </div>
  )
}
