import { addressDTO, api, MAX_AMOUNT, type AddressDTO, type CartItemDTO, type ErrorCode, type QuoteDTO } from '@webshop/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, call, hasCode } from '../api/client.ts'
import { read, useConfig, useUser } from '../api/queries.ts'
import { cart } from '../lib/cart.ts'
import { countryName, useMoney } from '../lib/format.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote, TextLink } from '../ui/controls.tsx'
import { TextField } from '../ui/fields.tsx'
import { Select } from '../ui/Select.tsx'
import { Totals } from '../ui/shopParts.tsx'
import { CARD } from '../ui/styles.ts'
import { OrderLines } from './OrderLines.tsx'

/** Where the words of the server do not say what to do next. */
const MESSAGES: Partial<Record<ErrorCode, string>> = {
  'order.total_changed': 'A price has changed. The new total is in the summary. Please check it and continue.',
  'product.insufficient_stock': 'Somebody was faster: there are not enough pieces left of a product in your cart.',
  'product.not_available': 'A product in your cart is no longer sold.',
  'order.checkout_reused': 'Your order changed while it was being sent. Please check it and continue.',
  'generic.too_many_requests': 'You started many orders in a short time. Please try again in an hour. Your cart stays as it is.',
}

export function CheckoutForm({ items, quote, isOld, lastAddress }: { items: CartItemDTO[]; quote: QuoteDTO; isOld: boolean; lastAddress: AddressDTO | null }) {
  const { countries, taxPercent } = useConfig()
  const user = useUser()
  const money = useMoney()
  const client = useQueryClient()
  const navigate = useNavigate()
  const options = countries.map((code) => ({ value: code, label: countryName(code) })).sort((a, b) => a.label.localeCompare(b.label))
  const checkout = useRef({ content: '', id: '' })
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
    const key = JSON.stringify(content)
    if (checkout.current.content !== key) checkout.current = { content: key, id: crypto.randomUUID() }
    try {
      const order = await call(api.orders.create, { body: { checkoutId: checkout.current.id, ...content } })
      client.setQueryData(read(api.orders.get, { params: { id: order.id } }).queryKey, order)
      void client.invalidateQueries({ queryKey: [api.orders.list.path] })
      // The products have less stock now.
      void client.invalidateQueries({ queryKey: [api.catalog.product.path] })
      // First away from here, or this page would show an empty cart for a moment.
      await navigate(`/orders/${order.id}`, { replace: true, flushSync: true })
      cart.remove(...items.map((item) => item.productId))
    } catch (error) {
      if (hasCode(error, 'order.checkout_reused')) checkout.current = { content: '', id: '' }
      if (hasCode(error, 'order.total_changed', 'product.insufficient_stock', 'product.not_available', 'order.checkout_reused')) {
        // The message speaks of the new prices, so it waits for them. If they do not come, the old ones stay and the server refuses again.
        await client.invalidateQueries({ queryKey: [api.orders.quote.path] })
      }
      throw toFormError(error)
    }
  })
  const field = (name: Exclude<keyof typeof initial, 'country'>) => ({ ...form.field(name), value: form.values[name] })

  return (
    <form noValidate onSubmit={form.submit} className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
      <div role="group" aria-labelledby="address" className={`${CARD} min-w-0 p-4 sm:p-5`}>
        <h2 id="address" className="mb-4 text-lg font-semibold">Shipping address</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField {...field('name')} label="Full name" autoComplete="shipping name" maxLength={100} className="sm:col-span-2" />
          <TextField {...field('line1')} label="Street and number" autoComplete="shipping address-line1" maxLength={120} className="sm:col-span-2" />
          <TextField {...field('line2')} label="Apartment, floor, company (optional)" autoComplete="shipping address-line2" maxLength={120} className="sm:col-span-2" />
          <TextField {...field('postalCode')} label="Postal code" autoComplete="shipping postal-code" maxLength={20} />
          <TextField {...field('city')} label="City" autoComplete="shipping address-level2" maxLength={80} />
          <TextField {...field('state')} label="State or region (optional)" autoComplete="shipping address-level1" maxLength={80} />
          <Select {...form.field('country')} label="Country" options={options} />
        </div>
      </div>
      <section aria-labelledby="summary" className={`${CARD} space-y-4 p-4 sm:p-5`}>
        <h2 id="summary" className="text-lg font-semibold">Your order</h2>
        <div aria-busy={isOld} className={`space-y-4 ${isOld ? 'opacity-60 transition-opacity delay-200' : ''}`}>
          <OrderLines lines={quote.lines} />
          <Totals totals={quote.totals} taxPercent={taxPercent} />
        </div>
        <ErrorNote>{form.error}</ErrorNote>
        {!quote.canOrder && (
          <p className="text-sm">
            {quote.totals.total > MAX_AMOUNT
              ? `One order can cost at most ${money(MAX_AMOUNT)}. `
              : !(wasSent && form.error) && 'Something in your cart is not available as you want it. '}<TextLink to="/cart">Change your cart</TextLink>
          </p>
        )}
        <Button type="submit" look="primary" className="w-full" isBusy={form.isBusy} disabled={!quote.canOrder || isOld}>Continue to payment</Button>
      </section>
    </form>
  )
}

/** Puts an error next to its field, and into words that say how to go on. */
function toFormError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error
  if (error.code === 'order.country_not_served') return new ApiError(error.code, '', { country: [error.message] })
  // The address is a part of what is sent, but the whole form here.
  const fields = Object.fromEntries(Object.entries(error.fields).map(([name, messages]) => [name.replace(/^shippingAddress\./, ''), messages]))
  return new ApiError(error.code, (error.code !== 'offline' && MESSAGES[error.code]) || error.message, fields)
}
