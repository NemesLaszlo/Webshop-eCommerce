import { expect, it } from 'vitest'
import { createSentIds } from '../../src/hooks/useSentIds.ts'

it('sends the same change with the same id until it has arrived', () => {
  const sent = createSentIds()
  const id = sent.idOf([500, 'A scratch'])
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  expect(sent.idOf([500, 'A scratch'])).toBe(id)
  const other = sent.idOf([500, 'Too late'])
  expect(other).not.toBe(id)

  sent.forget(id)
  expect(sent.idOf([500, 'A scratch'])).not.toBe(id)
  expect(sent.idOf([500, 'Too late'])).toBe(other)
  sent.forget()
  expect(sent.idOf([500, 'Too late'])).not.toBe(other)
})
