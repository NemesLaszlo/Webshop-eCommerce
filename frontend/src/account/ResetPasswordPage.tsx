import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AuthPage } from './AuthPage.tsx'
import { NewLink } from './NewLink.tsx'
import { NewPassword } from './NewPassword.tsx'

export function Component() {
  const { hash, pathname } = useLocation()
  const navigate = useNavigate()
  const [token, setToken] = useState('')
  // A second link that is opened in the same tab only changes this part of the address.
  if (hash.length > 1 && hash.slice(1) !== token) setToken(hash.slice(1))
  // Whoever has the token can set the password, so it must not stay in the history or in a picture of the screen.
  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true })
  }, [hash, pathname, navigate])

  return (
    <AuthPage title="Set a new password">
      {token ? <NewPassword key={token} token={token} /> : <NewLink text="Open the link from the email again, or ask for a new one." />}
    </AuthPage>
  )
}
