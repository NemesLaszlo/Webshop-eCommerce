import { api, type OrderDTO } from '@webshop/shared'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { call, hasCode } from '../api/client.ts'
import { forgetEndedSession, read, useConfig, useUser } from '../api/queries.ts'
import { cart } from '../lib/cart.ts'
import { useMoney } from '../lib/format.ts'
import { reword, TOO_MANY_PAYMENT_CALLS } from '../lib/reword.ts'
import { Button, ButtonLink, ErrorNote } from '../ui/controls.tsx'
import { Loading } from '../ui/page.tsx'
import { stripeQuery, useStripeAppearance } from './stripe.ts'

const orderKey = (id: string) => read(api.orders.get, { params: { id } }).queryKey

/**
 * Stripe's form to pay an order. What Stripe answers in the browser is never shown as "paid": the server asks Stripe itself, and the
 * page shows what the server says.
 */
export function PaymentForm({ order, onTooSmall }: {
  order: OrderDTO
  /** Nobody can pay this order, and the server has cancelled it. Its products are in the cart again. */
  onTooSmall: () => void
}) {
  const { stripePublishableKey } = useConfig()
  const client = useQueryClient()
  const appearance = useStripeAppearance()
  const stripe = useQuery(stripeQuery(stripePublishableKey))
  const payment = useQuery({
    ...read(api.orders.startPayment, { params: { id: order.id } }),
    // Not stopped when the customer leaves the page: the answer can mean that the cart gets its products back.
    queryFn: async () => {
      try {
        return await call(api.orders.startPayment, { params: { id: order.id } }).catch(reword({ 'generic.too_many_requests': TOO_MANY_PAYMENT_CALLS }))
      } catch (error) {
        if (hasCode(error, 'payment.amount_too_small')) {
          cart.putBack(order.lines)
          onTooSmall()
          for (const { path } of [api.orders.list, api.catalog.product]) void client.invalidateQueries({ queryKey: [path] })
        }
        // The order is not what this page thinks: paid in another tab, cancelled, or its time is over. When it is loaded again, this form
        // is gone in most cases, so its message waits for that.
        if (hasCode(error, 'order.wrong_status', 'payment.in_progress', 'payment.amount_too_small')) await client.invalidateQueries({ queryKey: orderKey(order.id) })
        throw error
      }
    },
    staleTime: Infinity,
    // The secret is not kept longer than the form.
    gcTime: 0,
  })

  if (hasCode(payment.error, 'order.wrong_status')) {
    return (
      <div role="alert" className="space-y-3 text-sm">
        <p>The time to pay is over, so this order will be cancelled.</p>
        <ButtonLink to="/">To the products</ButtonLink>
      </div>
    )
  }
  if (stripe.error || payment.error) {
    return (
      <div className="space-y-3">
        <ErrorNote>
          {payment.error?.message ?? 'The payment form could not be loaded. It comes from Stripe (js.stripe.com). Check your connection, and allow this address if you use a blocker.'}
        </ErrorNote>
        <Button
          isBusy={(stripe.isError && stripe.isFetching) || (payment.isError && payment.isFetching)}
          onClick={() => {
            if (stripe.error) void stripe.refetch()
            if (payment.error) void payment.refetch()
          }}
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!stripe.data || !payment.data) return <Loading />
  return (
    <Elements stripe={stripe.data} options={{ clientSecret: payment.data.clientSecret, appearance }}>
      <Fields order={order} />
    </Elements>
  )
}

function Fields({ order }: { order: OrderDTO }) {
  const stripe = useStripe()
  const elements = useElements()
  const client = useQueryClient()
  const money = useMoney(order.currency)
  const email = useUser()?.email
  const [state, setState] = useState<'loading' | 'ready' | 'busy' | 'sent' | 'broken'>('loading')
  const [error, setError] = useState(order.paymentError ? `The last try did not work: ${order.paymentError}` : '')

  /** Lets the server ask Stripe. The page then shows the new state of the order, without this form if it is paid. */
  const check = async () => {
    setState('busy')
    try {
      const fresh = await call(api.orders.refreshPayment, { params: { id: order.id } })
      client.setQueryData(orderKey(order.id), fresh)
      void client.invalidateQueries({ queryKey: [api.orders.list.path] })
      setState('ready')
    } catch (problem) {
      forgetEndedSession(problem)
      setState('sent')
    }
  }

  const pay = async (event: FormEvent) => {
    event.preventDefault()
    if (!stripe || !elements || state !== 'ready') return
    setState('busy')
    setError('')
    const { error: problem } = await stripe.confirmPayment({
      elements,
      // Some ways to pay leave the shop, and come back here.
      confirmParams: { return_url: `${window.location.origin}/orders/${order.id}` },
      redirect: 'if_required',
    })
    if (!problem) return check()
    // Stripe shows what is wrong with a field at the field.
    if (problem.type !== 'validation_error') setError(problem.message ?? 'The payment did not work. Please try again or use another way to pay.')
    // It can also mean that this order was paid in another tab, and only the server knows.
    if (problem.code === 'payment_intent_unexpected_state') return check()
    setState('ready')
  }

  if (state === 'sent') {
    return (
      <div className="space-y-3">
        <ErrorNote>Your payment was sent, but the shop could not check it yet. Please do not pay again.</ErrorNote>
        <Button onClick={() => void check()}>Check again</Button>
      </div>
    )
  }
  if (state === 'broken') {
    return (
      <div className="space-y-3">
        <ErrorNote>The payment form could not be loaded.</ErrorNote>
        <Button onClick={() => setState('loading')}>Try again</Button>
      </div>
    )
  }
  return (
    <form noValidate onSubmit={(event) => void pay(event)} className="space-y-4">
      {state === 'loading' && <Loading />}
      <PaymentElement
        onReady={() => setState((current) => (current === 'loading' ? 'ready' : current))} onLoadError={() => setState('broken')}
        options={{
          layout: { type: 'accordion', defaultCollapsed: false },
          defaultValues: { billingDetails: toBillingDetails(order, email) },
          // Stripe's own account would open more fields as soon as the card is typed, and push the button away.
          wallets: { link: 'never' },
        }}
      />
      <ErrorNote>{error}</ErrorNote>
      {state !== 'loading' && <Button type="submit" look="primary" isBusy={state === 'busy'} className="w-full">{state === 'busy' ? 'Paying…' : `Pay ${money(order.totals.total)}`}</Button>}
    </form>
  )
}

const toBillingDetails = ({ shippingAddress: address }: OrderDTO, email: string | undefined) => ({
  name: address.name,
  ...(email && { email }),
  address: { line1: address.line1, line2: address.line2, city: address.city, state: address.state, postal_code: address.postalCode, country: address.country },
})
