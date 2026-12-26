import { ConfirmEmail } from './ConfirmEmail.tsx'
import { useLinkToken } from './useLinkToken.ts'

export function Component() {
  const token = useLinkToken()
  // Another link starts from the beginning.
  return <ConfirmEmail key={token} token={token} />
}
