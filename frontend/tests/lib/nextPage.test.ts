import { describe, expect, it } from 'vitest'
import { readNextPage, readPayment, signInPath, withNext } from '../../src/lib/nextPage.ts'

const ORIGIN = 'https://shop.example'
const read = (next: string) => readNextPage(new URLSearchParams({ next }), ORIGIN)
const paramsOf = (path: string) => new URL(path, ORIGIN).searchParams

describe('the page after signing in', () => {
  it.each(['/checkout', '/orders?page=2', '/products/a%20b'])('is %s when it is one of this shop', (next) => {
    expect(read(next)).toBe(next)
  })
  it.each([
    '', 'orders', 'https://evil.com', '//evil.com', '/\\evil.com', '/\t/evil.com', 'javascript:alert(1)', 'https:evil.com',
    // Addresses of this shop, whose path alone leads to another one.
    '/.//evil.com', '/%2e//evil.com', '/x/..//evil.com', '/.\\/evil.com',
  ])('is the first one instead of %j', (next) => {
    expect(read(next)).toBe('/')
  })
  it('survives the way through both forms', () => {
    const signIn = signInPath({ pathname: '/orders', search: '?page=2', state: null })
    expect(signIn).toBe('/login?next=%2Forders%3Fpage%3D2')
    expect(readNextPage(paramsOf(withNext('/register', paramsOf(signIn))), ORIGIN)).toBe('/orders?page=2')
    expect(withNext('/register', new URLSearchParams())).toBe('/register')
  })
})

describe('signing in after a payment', () => {
  const fromStripe = '?payment_intent=pi_1&payment_intent_client_secret=pi_1_secret_2&redirect_status='
  it('is known when the bank leads back, and the secret goes no further', () => {
    const signIn = signInPath({ pathname: '/orders/1', search: `${fromStripe}succeeded`, state: null })
    expect(signIn).not.toContain('secret')
    expect(readPayment(paramsOf(signIn))).toBe('sent')
  })
  it.each(['sent', 'unknown'] as const)('says no more than is known when the session ended before the shop could check it: %s', (payment) => {
    const signIn = signInPath({ pathname: '/orders/1', search: '', state: { payment } })
    expect(readPayment(paramsOf(signIn))).toBe(payment)
    expect(readNextPage(paramsOf(signIn), ORIGIN)).toContain('/orders/1?payment_intent=')
  })
  it.each([
    ['unknown', '/orders/1?payment_intent='], ['sent', '/orders/1?payment_intent=&redirect_status=succeeded'],
  ] as const)('forgets what the address says about an older try: %s', (payment, next) => {
    for (const old of ['succeeded', 'failed']) {
      const signIn = signInPath({ pathname: '/orders/1', search: `${fromStripe}${old}`, state: { payment } })
      expect(signIn).toBe(`/login?next=${encodeURIComponent(next)}`)
      expect(readPayment(paramsOf(signIn))).toBe(payment)
    }
  })
  it('is something else when the bank refused, or nobody paid', () => {
    expect(readPayment(paramsOf(signInPath({ pathname: '/orders/1', search: `${fromStripe}failed`, state: null })))).toBeNull()
    expect(readPayment(paramsOf(signInPath({ pathname: '/orders/1', search: '', state: null })))).toBeNull()
    expect(readPayment(new URLSearchParams())).toBeNull()
  })
})
