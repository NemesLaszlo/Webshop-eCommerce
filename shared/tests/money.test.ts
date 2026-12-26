import { describe, expect, it } from 'vitest'
import { calculateTotals, formatMoney, parseMoney, toDecimalText, toSlug } from '../src/index.ts'

const rules = { shippingFee: 990, freeShippingFrom: 10_000, taxPercent: 27 }

describe('calculateTotals', () => {
  it('adds the shipping fee below the limit and shows the tax that is inside', () => {
    expect(calculateTotals([{ unitPrice: 2_999, quantity: 2 }], rules)).toEqual({ items: 5_998, shipping: 990, tax: 1_486, total: 6_988 })
  })
  it('ships for free from the limit on', () => {
    expect(calculateTotals([{ unitPrice: 10_000, quantity: 1 }], rules)).toMatchObject({ shipping: 0, total: 10_000 })
    expect(calculateTotals([{ unitPrice: 9_999, quantity: 1 }], rules)).toMatchObject({ shipping: 990 })
  })
  it('always charges shipping without a limit', () => {
    expect(calculateTotals([{ unitPrice: 99_999, quantity: 1 }], { ...rules, freeShippingFrom: null }).shipping).toBe(990)
  })
  it('is zero for an empty cart', () => {
    expect(calculateTotals([], rules)).toEqual({ items: 0, shipping: 0, tax: 0, total: 0 })
  })
})

describe('money as text', () => {
  it.each([['129.99', 12_999], ['129,99', 12_999], ['1.15', 115], ['5', 500], ['5.5', 550], [' 7 ', 700]])('reads %s', (text, amount) => {
    expect(parseMoney(text, 'eur')).toBe(amount)
  })
  it.each(['', 'abc', '1.234', '-5', '1.', '1e3', '1,000.00'])('refuses "%s"', (text) => {
    expect(parseMoney(text, 'eur')).toBeNull()
  })
  it('knows currencies without decimals', () => {
    expect(parseMoney('500', 'jpy')).toBe(500)
    expect(parseMoney('500.5', 'jpy')).toBeNull()
    expect(formatMoney(500, 'jpy')).toBe('¥500')
  })
  it('writes amounts', () => {
    expect(formatMoney(12_999, 'eur')).toBe('€129.99')
    expect(toDecimalText(5, 'eur')).toBe('0.05')
  })
  it('writes the fee of a Stripe account in a currency that the shop cannot sell in', () => {
    expect(formatMoney(12_999, 'sgd')).toBe('SGD\u00a0129.99')
    expect(formatMoney(12_999, 'krw')).toBe('₩12,999')
  })
})

describe('toSlug', () => {
  it.each([['Canon EOS 80D', 'canon-eos-80d'], ['  Őszi túra – cipő! ', 'oszi-tura-cipo'], ['***', '']])('turns "%s" into "%s"', (name, slug) => {
    expect(toSlug(name)).toBe(slug)
  })
})
