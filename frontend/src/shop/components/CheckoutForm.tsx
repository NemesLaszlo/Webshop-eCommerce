import { addressDTO, api, MAX_AMOUNT, type AddressDTO, type CartItemDTO, type QuoteDTO } from '@webshop/shared'
import { useQueryClient } from '@tanstack/react-query'
import { MapPin, ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, call, hasCode } from '../../api/client.ts'
import { keepAnswer, orderKey, policiesQuery, useConfig, usePolicyVersions, useRefresh, useUser } from '../../api/queries.ts'
import { useForm } from '../../hooks/useForm.ts'
import { usePageGone } from '../../hooks/usePageGone.ts'
import { useSentIds } from '../../hooks/useSentIds.ts'
import { cart } from '../../lib/cart.ts'
import { countryName, useMoney } from '../../lib/format.ts'
import { liftFields, placeError, reword } from '../../lib/serverErrors.ts'
import { Button, ErrorNote, TextLink } from '../../ui/controls.tsx'
import { TextField } from '../../ui/fields.tsx'
import { OrderLines } from '../../ui/OrderLines.tsx'
import { Section } from '../../ui/page.tsx'
import { Select } from '../../ui/Select.tsx'
import { Totals } from '../../ui/shopParts.tsx'
import { whenOld } from '../../ui/styles.ts'
import { PolicyLine } from './PolicyLine.tsx'

/** Where the words of the server do not say what to do next. */
const MESSAGES = {
  'order.total_changed': 'A price has changed. The new total is in the summary. Please check it and continue.',
  'order.policies_changed': 'Our terms have changed. Please read them and continue.',
  'product.insufficient_stock': 'There is not enough stock left for a product in your cart.',
  'product.not_available': 'A product in your cart is no longer sold.',
  'order.checkout_reused': 'Your order changed while it was being sent. Please check it and continue.',
  'generic.too_many_requests': 'You started many orders in a short time. Please wait a while, then try again. Your cart stays as it is.',
}

export function CheckoutForm({ items, quote, isOld, lastAddress }: { items: CartItemDTO[]; quote: QuoteDTO; isOld: boolean; lastAddress: AddressDTO | null }) {
  const { countries, taxPercent } = useConfig()
  const user = useUser()
  const money = useMoney()
  const client = useQueryClient()
  const refresh = useRefresh()
  const navigate = useNavigate()
  const pageGone = usePageGone()
  const options = countries.map((code) => ({ value: code, label: countryName(code) })).sort((a, b) => a.label.localeCompare(b.label))
  const versions = usePolicyVersions()
  const sent = useSentIds()
  const [wasSent, setSent] = useState(false)

  const isServed = lastAddress !== null && countries.includes(lastAddress.country)
  const initial = {
    name: user?.name ?? '', line1: '', line2: '', postalCode: '', city: '', state: '', ...lastAddress,
    country: isServed ? lastAddress.country : countries.length === 1 ? countries[0] ?? '' : '',
  }
  const form = useForm(addressDTO, initial, async (shippingAddress) => {
    setSent(true)
    const content = { items, shippingAddress, expectedTotal: quote.totals.total }
    // The same content keeps its id: when only the answer got lost, sending it again finds the order instead of making a second one.
    // The versions of the terms are no part of the content: they can change between two tries, and the second one still has to find the order.
    const policies = { terms: versions.terms ?? null, returns: versions.returns ?? null }
    const send = () => call(api.orders.create, { body: { checkoutId: sent.idOf(content), ...content, policies } })
    const order = await send()
      .then((found) => {
        // It was placed by a try whose answer got lost, and is over since then. One that was paid is shown, never ordered again.
        if (found.status !== 'cancelled') return found
        sent.forget()
        return send()
      })
      .catch(async (error: unknown) => {
        if (hasCode(error, 'order.checkout_reused')) sent.forget()
        if (hasCode(error, 'order.total_changed', 'product.insufficient_stock', 'product.not_available', 'order.checkout_reused')) {
          // The message speaks of the new prices, so it waits for them. If they do not come, the old ones stay and the server refuses again.
          await refresh(api.orders.quote)
        }
        if (hasCode(error, 'order.policies_changed')) {
          // Also when the list was never there, because it could not be loaded with the shop.
          await client.fetchQuery({ ...policiesQuery, staleTime: 0 }).catch(() => { throw new ApiError('offline', 'We could not load our terms. Please try again.') })
        }
        throw error
      })
      .catch(reword(MESSAGES)).catch(placeError({ 'order.country_not_served': 'country' })).catch(liftFields('shippingAddress'))
    await keepAnswer(client, orderKey(order.id), order)
    // The products have less stock now.
    void refresh(api.orders.list, api.catalog.product)
    void navigate(`/orders/${order.id}`, { replace: true })
    // Without its products, this page would say that the cart is empty.
    await pageGone()
    cart.remove(...items.map((item) => item.productId))
  })
  const field = (name: Exclude<keyof typeof initial, 'country'>) => ({ ...form.field(name), value: form.values[name] })

  return (
    <form noValidate onSubmit={form.submit} className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Section title="Shipping address" icon={MapPin}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField {...field('name')} label="Full name" autoComplete="shipping name" className="sm:col-span-2" />
          <TextField {...field('line1')} label="Street and number" autoComplete="shipping address-line1" className="sm:col-span-2" />
          <TextField {...field('line2')} label="Apartment, floor, company (optional)" autoComplete="shipping address-line2" className="sm:col-span-2" />
          <TextField {...field('postalCode')} label="Postal code" autoComplete="shipping postal-code" />
          <TextField {...field('city')} label="City" autoComplete="shipping address-level2" />
          <TextField {...field('state')} label="State or region (optional)" autoComplete="shipping address-level1" />
          <Select {...form.field('country')} label="Country" options={options} />
        </div>
      </Section>
      <Section title="Your order" icon={ShoppingBag} className="space-y-4">
        <div aria-busy={isOld} className={`space-y-4 ${whenOld(isOld)}`}>
          <OrderLines lines={quote.lines} />
          <Totals totals={quote.totals} taxPercent={taxPercent} />
        </div>
        <ErrorNote>{form.error}</ErrorNote>
        <div>
          {/* Always there, because a screen reader only reads what changes inside. */}
          <p role="status" className="text-sm not-empty:mb-4">
            {!quote.canOrder && (
              <>
                {quote.totals.total > MAX_AMOUNT
                  ? `One order can cost at most ${money(MAX_AMOUNT)}. `
                  : !(wasSent && form.error) && 'Something in your cart is not available as you want it. '}<TextLink to="/cart">Change your cart</TextLink>
              </>
            )}
          </p>
          <PolicyLine versions={versions} />
          <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy} disabled={!quote.canOrder || isOld}>Continue to payment</Button>
        </div>
      </Section>
    </form>
  )
}
