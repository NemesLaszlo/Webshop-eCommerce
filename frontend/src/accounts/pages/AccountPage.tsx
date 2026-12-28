import { api } from '@webshop/shared'
import { useMutation } from '@tanstack/react-query'
import { KeyRound, Trash2, User } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { call } from '../../api/client.ts'
import { useSessionActions, useUser } from '../../api/queries.ts'
import { usePageGone } from '../../hooks/usePageGone.ts'
import { cart } from '../../lib/cart.ts'
import { Button, ErrorNote } from '../../ui/controls.tsx'
import { PageHeading, Section } from '../../ui/page.tsx'
import { DeleteAccount } from '../components/DeleteAccount.tsx'
import { PasswordForm } from '../components/PasswordForm.tsx'
import { ProfileForm } from '../components/ProfileForm.tsx'

export function Component() {
  const user = useUser()
  const { setUser } = useSessionActions()
  const navigate = useNavigate()
  const pageGone = usePageGone()
  const [isDeleting, setDeleting] = useState(false)
  const leave = async () => {
    // Whoever uses this browser next starts with an empty cart, also when the tab is closed before the next page is there.
    cart.clear()
    void navigate('/')
    // Without a user, this page would ask to sign in again.
    await pageGone()
    await setUser(null)
  }
  const signOut = useMutation({ mutationFn: () => call(api.account.logout, {}), onSuccess: leave })
  if (!user) return null
  return (
    <div className="mx-auto max-w-xl">
      <PageHeading title="Account"><Button isBusy={signOut.isPending} onClick={() => signOut.mutate()}>Sign out</Button></PageHeading>
      <div className="space-y-6">
        <ErrorNote>{signOut.error?.message}</ErrorNote>
        <Section title="Name and email" icon={User}><ProfileForm user={user} /></Section>
        <Section title="Password" icon={KeyRound}><PasswordForm /></Section>
        <Section title="Delete account" icon={Trash2}>
          <p className="mb-4 text-sm">This deletes your account. Your orders stay in our books.</p>
          <Button look="danger" onClick={() => setDeleting(true)}>Delete account</Button>
        </Section>
      </div>
      {isDeleting && <DeleteAccount onClose={() => setDeleting(false)} onDeleted={leave} />}
    </div>
  )
}
