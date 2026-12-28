import { FinishAccount } from '../components/FinishAccount.tsx'
import { useLinkToken } from '../hooks/useLinkToken.ts'

export function Component() {
  const token = useLinkToken()
  // Another link starts from the beginning.
  return <FinishAccount key={token} token={token} />
}
