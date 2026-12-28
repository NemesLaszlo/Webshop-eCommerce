import { useQuery } from '@tanstack/react-query'
import { api, readEmailLinkDTO } from '@webshop/shared'
import { useState, type ReactNode } from 'react'
import { hasCode } from '../../api/client.ts'
import { read, useUser } from '../../api/queries.ts'
import { focusMain } from '../../lib/focus.ts'
import { ButtonLink } from '../../ui/controls.tsx'
import { Loaded } from '../../ui/page.tsx'

/** Asks the server about the link before anybody fills in a form for it. `children` gets the address that the link was sent to. */
export function EmailLink({ token, isNew, children }: {
  token: string
  /** True on the page for new customers. A link that was made for the other page does not work. */
  isNew: boolean
  children: (email: string, onDead: () => void) => ReactNode
}) {
  // It can also end while the form is open.
  const [hasEnded, setEnded] = useState(false)
  const isComplete = readEmailLinkDTO.shape.token.safeParse(token).success
  const link = useQuery({
    ...read(api.account.readEmailLink, { body: { token } }),
    enabled: isComplete,
    // The server counts every question as a try, so coming back to the window must not ask again.
    staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
    // The token is in the key, so it goes when the page does.
    gcTime: 0,
  })
  if (!token) return <DeadLink isNew={isNew} text="Open the link from the email again." />
  if (!isComplete) return <div role="alert"><DeadLink isNew={isNew} text="This link is not complete. Open it from the email again." /></div>
  if (hasEnded || hasCode(link.error, 'account.email_link_invalid') || (link.data && link.data.isNew !== isNew)) {
    return <div role="alert"><DeadLink isNew={isNew} text="This link does not work any more." /></div>
  }
  return (
    <Loaded query={link}>
      {({ email }) => children(email, () => {
        setEnded(true)
        // The button that had it is gone.
        focusMain()
      })}
    </Loaded>
  )
}

function DeadLink({ isNew, text }: { isNew: boolean; text: string }) {
  const user = useUser()
  if (isNew && !user) {
    return (
      <div className="space-y-4 text-sm">
        <p>{text} If you already have an account, sign in. If not, ask for a new link.</p>
        <ButtonLink to="/login" look="primary" className="w-full">Sign in</ButtonLink>
        <ButtonLink to="/register" className="w-full">Ask for a new link</ButtonLink>
      </div>
    )
  }
  return (
    <div className="space-y-4 text-sm">
      <p className="[overflow-wrap:anywhere]">
        {text} {isNew ? `You are signed in as ${user?.email}.` : 'Your account shows which email address it has now. You can ask for a new link there.'}
      </p>
      <ButtonLink to="/account" look="primary" className="w-full">Go to your account</ButtonLink>
    </div>
  )
}
