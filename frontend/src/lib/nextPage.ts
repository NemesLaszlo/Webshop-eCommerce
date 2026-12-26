import type { Location } from 'react-router'

/** What Stripe adds to the address of an order when somebody comes back from paying. */
export const PAYMENT_PARAM = 'payment_intent'
const STATUS_PARAM = 'redirect_status'
/** What is known of a payment that the shop could not check: Stripe took it, or nobody knows. */
export type UncheckedPayment = 'sent' | 'unknown'
/** Goes with the address of its order. */
export interface PaymentState { payment?: UncheckedPayment }

/** The address of a page to sign in or register, which leads on to `next`. */
const leadTo = (path: string, next: string | null) => (next ? `${path}?next=${encodeURIComponent(next)}` : path)

/** Where somebody signs in who then comes back to this page. */
export function signInPath({ pathname, search, state }: Pick<Location, 'pathname' | 'search' | 'state'>): string {
  const params = new URLSearchParams(search)
  // Whoever has it can see the payment, so it goes no further.
  params.delete('payment_intent_client_secret')
  const { payment } = (state ?? {}) as PaymentState
  if (payment) {
    // As if Stripe had led back, so that the order page asks about the payment. What the address says is from an older try.
    params.set(PAYMENT_PARAM, '')
    params.delete(STATUS_PARAM)
  }
  if (payment === 'sent') params.set(STATUS_PARAM, 'succeeded')
  return leadTo('/login', pathname + (params.size ? `?${params.toString()}` : ''))
}

/** Another page to sign in or register, which leads on to the same place. Its link replaces the page, so that Back leaves both. */
export const withNext = (path: string, params: URLSearchParams): string => leadTo(path, params.get('next'))

/** Where to go after signing in. Only an address of this shop, or a link could lead somebody to a copy of it. */
export function readNextPage(params: URLSearchParams, origin = window.location.origin): string {
  const next = params.get('next') ?? ''
  const url = URL.canParse(next, origin) ? new URL(next, origin) : null
  if (!next.startsWith('/') || url?.origin !== origin) return '/'
  // "/.//evil.com" is an address of this shop, but its path alone is "//evil.com", which browsers take for another website.
  return url.pathname.startsWith('//') ? '/' : url.pathname + url.search
}

/** The payment that somebody has just made who has to sign in now, or null. */
export function readPayment(params: URLSearchParams): UncheckedPayment | null {
  const next = new URLSearchParams(params.get('next')?.split('?')[1])
  const status = next.get(STATUS_PARAM)
  if (!next.has(PAYMENT_PARAM) || status === 'failed') return null
  return status === 'succeeded' ? 'sent' : 'unknown'
}
