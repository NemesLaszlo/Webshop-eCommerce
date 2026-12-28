import { resetPasswordDTO } from '@webshop/shared'
import { AuthPage } from '../components/AuthPage.tsx'
import { NewLink } from '../components/NewLink.tsx'
import { NewPassword } from '../components/NewPassword.tsx'
import { useLinkToken } from '../hooks/useLinkToken.ts'

export function Component() {
  const token = useLinkToken()
  return (
    <AuthPage title="Set a new password">
      {!token
        ? <NewLink text="Open the link from the email again, or ask for a new one." />
        // The form has no place for this error.
        : resetPasswordDTO.shape.token.safeParse(token).success
          ? <NewPassword key={token} token={token} />
          : <div role="alert"><NewLink text="This link is not valid. Open the one from the email again, or ask for a new one." /></div>}
    </AuthPage>
  )
}
