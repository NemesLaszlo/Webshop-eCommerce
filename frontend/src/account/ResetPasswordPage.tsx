import { resetPasswordDTO } from '@webshop/shared'
import { KeyRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { focusMain } from '../lib/focus.ts'
import { AuthPage } from './AuthPage.tsx'
import { NewLink } from './NewLink.tsx'
import { NewPassword } from './NewPassword.tsx'

export function Component() {
  const { hash, pathname } = useLocation()
  const navigate = useNavigate()
  const [token, setToken] = useState(hash.slice(1))
  // A second link that is opened in the same tab only changes this part of the address.
  if (hash.length > 1 && hash.slice(1) !== token) setToken(hash.slice(1))
  // Whoever has the token can set the password, so it must not stay in the history or in a picture of the screen.
  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true })
  }, [hash, pathname, navigate])
  // To the browser, a second link is the same page, so nothing else moves the focus to the new form.
  const shownToken = useRef(token)
  useEffect(() => {
    if (shownToken.current === token) return
    shownToken.current = token
    focusMain()
  }, [token])

  return (
    <AuthPage title="Set a new password" icon={KeyRound}>
      {!token
        ? <NewLink text="Open the link from the email again, or ask for a new one." />
        // The form has no place for this error.
        : resetPasswordDTO.shape.token.safeParse(token).success
          ? <NewPassword key={token} token={token} />
          : <div role="alert"><NewLink text="This link is not valid. Open the one from the email again, or ask for a new one." /></div>}
    </AuthPage>
  )
}
