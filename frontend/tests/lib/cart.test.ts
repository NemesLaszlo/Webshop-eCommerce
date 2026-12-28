import { beforeEach, expect, it, vi } from 'vitest'

const KEY = 'webshop.cart'
const [mug, lamp] = [{ productId: '1'.repeat(24), quantity: 1 }, { productId: '2'.repeat(24), quantity: 1 }]

let stored: Map<string, string>
let isFull: boolean
beforeEach(() => {
  stored = new Map()
  isFull = false
  vi.resetModules()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (isFull) throw new DOMException('Full', 'QuotaExceededError')
      stored.set(key, value)
    },
  })
})
const open = async () => (await import('../../src/lib/cart.ts')).cart
const inStorage = () => JSON.parse(stored.get(KEY) ?? '[]') as unknown

it('keeps what another tab changed a moment ago', async () => {
  const cart = await open()
  cart.add(mug.productId, 1)
  // The event for this tab is still on its way.
  stored.set(KEY, JSON.stringify([mug, lamp]))
  cart.setQuantity(mug.productId, 3)
  expect(inStorage()).toEqual([{ ...mug, quantity: 3 }, lamp])
})

it('stays in memory when the browser does not store it', async () => {
  isFull = true
  const cart = await open()
  cart.add(mug.productId, 1)
  cart.add(lamp.productId, 1)
  expect(inStorage()).toEqual([])
  // As soon as there is space again, everything is stored.
  isFull = false
  cart.setQuantity(lamp.productId, 2)
  expect(inStorage()).toEqual([mug, { ...lamp, quantity: 2 }])
})

it('works without a storage that can be read', async () => {
  vi.stubGlobal('localStorage', undefined)
  const cart = await open()
  expect(cart.add(mug.productId, 1)).toBe(true)
})
