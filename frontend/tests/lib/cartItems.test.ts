import { MAX_CART_LINES, MAX_QUANTITY, quoteCartDTO } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { parseCart, withAdded, withPutBack, withQuantity } from '../../src/lib/cartItems.ts'

const item = (number: number, quantity = 1) => ({ productId: number.toString(16).padStart(24, '0'), quantity })
const many = (count: number) => Array.from({ length: count }, (_, i) => item(i))

describe('a stored cart', () => {
  it('comes back as it was', () => {
    expect(parseCart(JSON.stringify([item(1, 2), item(2, MAX_QUANTITY)]))).toEqual([item(1, 2), item(2, MAX_QUANTITY)])
  })
  it.each([null, '', '{', 'null', '{}', '"text"', '[null, 1, []]'])('is empty when it is %j', (stored) => {
    expect(parseCart(stored)).toEqual([])
  })
  it('loses only what the server would refuse', () => {
    const wrong = [{ productId: 'teapot', quantity: 1 }, item(3, 0), item(4, 1.5), item(5, MAX_QUANTITY + 1), { productId: item(6).productId }, item(1, 7)]
    expect(parseCart(JSON.stringify([item(1), ...wrong, item(2)]))).toEqual([item(1), item(2)])
    const long = parseCart(JSON.stringify(many(MAX_CART_LINES + 5)))
    expect(long).toHaveLength(MAX_CART_LINES)
    expect(quoteCartDTO.safeParse({ items: long }).success).toBe(true)
  })
})

describe('a cart', () => {
  it('adds to what is there, up to the most that can be ordered', () => {
    expect(withAdded([item(1, 2)], item(1, 3))).toEqual([item(1, 5)])
    expect(withAdded([item(1, 98)], item(1, 3))).toEqual([item(1, MAX_QUANTITY)])
    expect(withAdded([item(1)], item(2))).toEqual([item(1), item(2)])
    expect(withQuantity([item(1, 5)], item(1).productId, 0)).toEqual([item(1, 1)])
  })
  it('that is full takes more of its products, but no other one', () => {
    const full = many(MAX_CART_LINES)
    expect(withAdded(full, item(MAX_CART_LINES))).toBe(full)
    expect(withAdded(full, item(0))[0]).toEqual(item(0, 2))
  })
  it('gets the products of an order back without losing what is in it by now', () => {
    expect(withPutBack([item(1, 5)], [item(1, 2), item(2, 3)])).toEqual([item(1, 5), item(2, 3)])
  })
})
