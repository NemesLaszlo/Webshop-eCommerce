import { api, type OrderDTO } from '@webshop/shared'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { call, hasCode } from '../api/client.ts'
import { followSession, keepAnswer, orderKey, read, useConfig, useRefresh, useUser } from '../api/queries.ts'
import { cart } from '../lib/cart.ts'
import { useMoney } from '../lib/format.ts'
import type { PaymentState } from '../lib/nextPage.ts'
import { reword, TOO_MANY_PAYMENT_CALLS } from '../lib/serverErrors.ts'
import { Button, ButtonLink, ErrorNote } from '../ui/controls.tsx'
import { Loading } from '../ui/page.tsx'
import { stripeQuery, useStripeAppearance } from './stripe.ts'
import { isPayable } from './useOrder.ts'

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
  const refresh = useRefresh()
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
          void refresh(api.orders.list, api.catalog.product)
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
        <p>The time to pay is over, so this order will be canceled.</p>
        <ButtonLink to="/">Browse products</ButtonLink>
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
  const refresh = useRefresh()
  const navigate = useNavigate()
  const money = useMoney(order.currency)
  const email = useUser()?.email
  const [state, setState] = useState<'loading' | 'ready' | 'busy' | 'sent' | 'broken'>('loading')
  const [error, setError] = useState(order.paymentError ? `The last payment attempt failed: ${order.paymentError}` : '')

  /**
   * Lets the server ask Stripe. The page then shows the new state of the order, without this form if it is paid. Returns whether the
   * customer has to try again.
   */
  const check = async (): Promise<boolean> => {
    setState('busy')
    try {
      const fresh = await call(api.orders.refreshPayment, { params: { id: order.id } })
      await keepAnswer(client, orderKey(order.id), fresh)
      void refresh(api.orders.list)
      setState('ready')
      return isPayable(fresh)
    } catch (problem) {
      // The page to sign in comes next, and has to say that there was a payment.
      if (hasCode(problem, 'account.not_signed_in')) await navigate('.', { replace: true, state: { isPaymentSent: true } satisfies PaymentState })
      followSession(problem)
      setState('sent')
      return false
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
    // Only the server knows whether the payment arrived: also when the answer of Stripe was lost, or the order was paid in another tab.
    const isUnknown = !problem || problem.code === 'payment_intent_unexpected_state' || problem.type === 'api_connection_error' || problem.type === 'api_error'
    if (isUnknown && !(await check())) return
    // Stripe shows what is wrong with a field at the field.
    if (problem && problem.type !== 'validation_error') setError(problem.message ?? 'The payment did not work. Please try again or use another way to pay.')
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
