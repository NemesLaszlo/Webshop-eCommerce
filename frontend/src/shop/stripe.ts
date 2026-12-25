import type { Appearance } from '@stripe/stripe-js'
// The other entry of this package loads the script of Stripe as soon as it is imported, also for people who only look at an old order.
import { loadStripe } from '@stripe/stripe-js/pure'
import { queryOptions } from '@tanstack/react-query'
import { useMemo, useSyncExternalStore } from 'react'

/** Stripe allows only its own copy of the script, so a blocker or a bad connection can keep it away. */
export const stripeQuery = (publishableKey: string) => queryOptions({
  queryKey: ['stripe', publishableKey],
  queryFn: async () => {
    const stripe = await loadStripe(publishableKey, { locale: 'en' })
    if (!stripe) throw new Error('Stripe.js is not there')
    return stripe
  },
  staleTime: Infinity,
  gcTime: Infinity,
  // It tries twice by itself.
  retry: false,
  structuralSharing: false,
})

const darkMode = window.matchMedia('(prefers-color-scheme: dark)')
const subscribe = (listener: () => void) => {
  darkMode.addEventListener('change', listener)
  return () => darkMode.removeEventListener('change', listener)
}

/** The colors of the shop for the form of Stripe. It is in a frame, where the CSS of the shop does not reach. */
export function useStripeAppearance(): Appearance {
  const isDark = useSyncExternalStore(subscribe, () => darkMode.matches)
  return useMemo(() => {
    const styles = getComputedStyle(document.documentElement)
    const color = (name: string) => styles.getPropertyValue(`--${name}`).trim()
    const focus = { borderColor: color('accent'), boxShadow: 'none', outline: `2px solid ${color('accent')}`, outlineOffset: '1px' }
    const border = { border: `1px solid ${color('field')}`, boxShadow: 'none' }
    return {
      theme: isDark ? 'night' : 'stripe',
      variables: {
        colorPrimary: color('accent'), colorBackground: color('surface'), colorText: color('ink'), colorTextSecondary: color('muted'),
        colorTextPlaceholder: color('muted'), colorDanger: color('danger'), colorWarning: color('warning'), iconColor: color('muted'),
        fontFamily: "system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif", fontSizeBase: '16px', borderRadius: '6px',
      },
      rules: {
        '.Input': border,
        '.Input:hover': { borderColor: color('ink') },
        '.Input:focus': focus,
        '.Input--invalid': { borderColor: color('danger'), boxShadow: 'none' },
        '.Label': { color: color('ink'), fontSize: '14px', fontWeight: '500' },
        '.Tab': { ...border, borderColor: color('line') },
        '.Tab--selected': { borderColor: color('accent'), boxShadow: 'none' },
        '.Tab:focus': focus,
        '.Block': { ...border, borderColor: color('line') },
      },
    }
  }, [isDark])
}
