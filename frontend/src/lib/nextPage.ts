import type { Location } from 'react-router'

/** What Stripe adds to the address of an order when somebody comes back from paying. */
export const PAYMENT_PARAM = 'payment_intent'
/** Goes with the address of an order when its payment was sent and the shop could not check it. */
export interface PaymentState { isPaymentSent?: boolean }

/** The address of a page to sign in or register, which leads on to `next`. */
const leadTo = (path: string, next: string | null) => (next ? `${path}?next=${encodeURIComponent(next)}` : path)

/** Where somebody signs in who then comes back to this page. */
export function signInPath({ pathname, search, state }: Pick<Location, 'pathname' | 'search' | 'state'>): string {
  const params = new URLSearchParams(search)
  // Whoever has it can see the payment, so it goes no further.
  params.delete('payment_intent_client_secret')
  if ((state as PaymentState | null)?.isPaymentSent) params.set(PAYMENT_PARAM, '')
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

/** Whether somebody has to sign in who has just paid. */
export function isAfterPayment(params: URLSearchParams): boolean {
  const next = new URLSearchParams(params.get('next')?.split('?')[1])
  return next.has(PAYMENT_PARAM) && next.get('redirect_status') !== 'failed'
}
