import { RESERVATION_MINUTES } from '@webshop/shared'
import { CreditCard, Lock, Percent, Truck, Undo2 } from 'lucide-react'
import { useConfig } from '../api/queries.ts'
import { listCountries, useShippingCost } from '../lib/format.ts'
import { PageHeading, Section } from '../ui/page.tsx'

/** What everybody can read before they buy. The numbers come from the settings of the shop, and everything else is what the server does: docs/payments.md */
export function Component() {
  const { countries, taxPercent } = useConfig()
  const shipping = useShippingCost()
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading title="Payment and shipping" />
      <div className="space-y-4 text-sm [&_p+p]:mt-2">
        <Section title="How to pay" icon={CreditCard}>
          <p>You order first, and pay on the page of your order. The payment form shows the ways to pay that you can use for it. Your bank may ask you to approve the payment.</p>
          <p>You are charged when you pay, not when you order. Some ways to pay, such as a direct debit, take a few days. The products stay reserved for that time, and you get an email when the payment is there.</p>
          <p>
            We hold the products for {RESERVATION_MINUTES} minutes after you order. Until then, you can also pay later from &quot;Your orders&quot;, or cancel the order there. If you
            have not paid by then, the order is canceled, you get an email, and it costs you nothing. Starting another order also cancels one that you have not paid.
          </p>
        </Section>
        <Section title="Who sees your data" icon={Lock}>
          <p>Stripe handles the payment. What you type into the payment form goes straight to Stripe, and this shop never sees the number or the security code of your card.</p>
          <p>Stripe also gets the amount, the number of your order, your name, your address and your email address. It does not get the list of products.</p>
          <p>The shop keeps how you paid, for example &quot;Visa&quot; and the last four digits of the card, and the number that Stripe gave the payment.</p>
        </Section>
        <Section title="Refunds" icon={Undo2}>
          <p>A refund goes back the way you paid. You get an email when we have paid it back. Your bank may need 5 to 10 business days until you see it.</p>
        </Section>
        <Section title="Shipping" icon={Truck}>
          <p>{shipping} You see the total before you order.</p>
          <p>We ship to {listCountries(countries)}.</p>
          <p>You get an email when the parcel is on its way.</p>
        </Section>
        {taxPercent > 0 && (
          <Section title="Tax" icon={Percent}>
            <p>All prices and the shipping cost include {taxPercent}% tax. Your order shows how much of the total is tax.</p>
          </Section>
        )}
      </div>
    </div>
  )
}
