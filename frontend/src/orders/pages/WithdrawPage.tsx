import { idSchema } from '@webshop/shared'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useUser } from '../../api/queries.ts'
import { focusMain } from '../../lib/focus.ts'
import { WithdrawForm } from '../components/WithdrawForm.tsx'
import { WithdrawOrder } from '../components/WithdrawOrder.tsx'

/**
 * Where a customer withdraws from the contract. With `?order=` in the address, somebody who is signed in only confirms. Everybody else
 * fills in a form, because a customer without an account, or with a blocked one, still has a contract.
 */
export function Component() {
  const [params] = useSearchParams()
  const user = useUser()
  const orderId = idSchema.safeParse(params.get('order')).data
  const [wasSignedIn] = useState(user !== null)
  const hasSessionEnded = wasSignedIn && !user
  useEffect(() => {
    // The button that found out is gone, and the focus with it.
    if (hasSessionEnded && document.activeElement === document.body) focusMain()
  }, [hasSessionEnded])

  return (
    <div className="mx-auto max-w-xl">
      {user && orderId
        ? <WithdrawOrder key={`${user.id} ${orderId}`} orderId={orderId} user={user} />
        // Another person gets a form of their own, without what the last one typed into it.
        : <WithdrawForm key={user?.id ?? ''} user={user} orderId={orderId} hasSessionEnded={hasSessionEnded && orderId !== undefined} />}
    </div>
  )
}
