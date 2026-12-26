import { describe, expect, it } from 'vitest'
import { ORDER_STATUSES, takesWithdrawal, withdrawByNumberDTO, withdrawOrderDTO } from '../src/index.ts'

const form = { name: 'Anna Kiss', orderNumber: '100123', email: 'anna@example.com' }
/** The fields with a message, or null when the form is right. */
const refused = (changes: Partial<typeof form>) => {
  const { error } = withdrawByNumberDTO.safeParse({ ...form, ...changes })
  return error ? error.issues.map(({ path }) => path.join('.')) : null
}

describe('withdrawing without a sign-in', () => {
  it.each([
    'J.R.R. Tolkien', 'Dr. Kovács Éva', "O'Brien-Smith", 'Nguyễn Thị Minh Khai', '山田 一郎', 'محمد علي', 'Мария Иванова',
  ])('takes the name %s', (name) => {
    expect(refused({ name })).toBeNull()
  })

  it.each([
    'Anna 2', 'Anna ٢', 'see evil.example', 'a@b.co', 'http://x', 'x/y', 'Dr.Kovács', 'Anna\nKiss', 'a'.repeat(101), '',
    // What a mail program may still read as a period, or not see at all.
    'evil。example', 'evil．example', 'evil.\u00ADexample', 'evil.e\u200Cxample', 'evil.e\u0301xample',
  ])('refuses the name %j', (name) => {
    expect(refused({ name })).toContain('name')
  })

  it('takes a name of 100 characters', () => {
    expect(refused({ name: 'a'.repeat(100) })).toBeNull()
  })

  it.each(['10012a', '', '1234567890123', '-1', '1 2'])('refuses the order number %j', (orderNumber) => {
    expect(refused({ orderNumber })).toEqual(['orderNumber'])
  })

  it('refuses what is no email address', () => {
    expect(refused({ email: 'anna' })).toEqual(['email'])
  })
})

it('takes the whole order, or each product once', () => {
  const [mug, bowl] = ['a'.repeat(24), 'b'.repeat(24)]
  const accepts = (productIds: string[] | null) => withdrawOrderDTO.safeParse({ productIds }).success
  expect([accepts(null), accepts([mug, bowl]), accepts([]), accepts([mug, mug])]).toEqual([true, true, false, false])
})

describe('takesWithdrawal', () => {
  const PAID = ['paid', 'shipped', 'delivered']

  it.each(ORDER_STATUSES)('knows it for an order that is %s', (status) => {
    const isPaid = PAID.includes(status)
    // The server of the version before leaves the field out.
    expect(takesWithdrawal({ status })).toBe(isPaid)
    expect(takesWithdrawal({ status, withdrawal: null })).toBe(isPaid)
    expect(takesWithdrawal({ status, withdrawal: { closedAt: '2026-12-26T10:00:00.000Z' } })).toBe(isPaid)
    expect(takesWithdrawal({ status, withdrawal: { closedAt: null } })).toBe(false)
  })
})
