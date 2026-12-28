import { toDurationText } from '@webshop/shared'
import { CreditCard, Lock, Percent, Truck, Undo2 } from 'lucide-react'
import { useConfig } from '../../api/queries.ts'
import { listCountries, useShippingCost } from '../../lib/format.ts'
import { PageHeading, Section } from '../../ui/page.tsx'

/** What everybody can read before they buy. Shipping, countries and tax come from the settings of the shop. The rest describes what the server does: docs/payments.md */
export function Component() {
  const { countries, taxPercent, reservationMinutes } = useConfig()
  const shipping = useShippingCost()
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading title="Payment and shipping" />
      <div className="space-y-4 text-sm [&_p+p]:mt-2">
        <Section title="How to pay" icon={CreditCard}>
          <p>Place your order first, then pay on its page. The payment form shows the payment methods you can use. Your bank may ask you to approve the payment.</p>
          <p>
            You are charged when you pay, not when you order. Some methods, such as direct debit, take a few days. We keep the products for you until then, and email you when the
            payment arrives.
          </p>
          <p>
            We hold the products for {toDurationText(reservationMinutes)} after you order. Until then, you can pay or cancel from &quot;Your orders&quot;. If you have not paid by then, we
            cancel the order and email you, and you are not charged. Starting a new order also cancels an unpaid one.
          </p>
        </Section>
        <Section title="Who sees your data" icon={Lock}>
          <p>Stripe handles the payment. What you type into the payment form goes straight to Stripe, and we never see the number or the security code of your card.</p>
          <p>
            Stripe also gets the amount, the number of your order, your name and your address, and your email address for payment methods that need it. It does not get the list of
            products.
          </p>
          <p>We keep how you paid, for example &quot;Visa&quot; and the last four digits of the card, and Stripe&apos;s ID for the payment.</p>
        </Section>
        <Section title="Refunds" icon={Undo2}>
          <p>Refunds go back to the payment method you used. We email you when one is paid back. Your bank may take 5 to 10 business days to show it.</p>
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
