import { useState } from 'react'
import { PageHeading } from '../../ui/page.tsx'
import { CartContent } from '../components/CartContent.tsx'
import { QuotedCart } from '../components/QuotedCart.tsx'

export function Component() {
  const [removed, setRemoved] = useState('')
  return (
    <>
      <PageHeading title="Cart" />
      {/* Here and not in the list, so that it is still there after the last product. */}
      <p role="status" className="sr-only">{removed}</p>
      <QuotedCart>{(cart) => <CartContent {...cart} onRemoved={setRemoved} />}</QuotedCart>
    </>
  )
}
