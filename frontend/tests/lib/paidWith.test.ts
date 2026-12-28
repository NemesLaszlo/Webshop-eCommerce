import { describe, expect, it } from 'vitest'
import { paidWithText } from '../../src/lib/paidWith.ts'

const card = (brand: string | null, last4: string | null) => paidWithText({ type: 'card', brand, last4 })
const other = (type: string) => paidWithText({ type, brand: null, last4: null })

describe('how an order was paid', () => {
  it('names the card by its brand and its last digits', () => {
    expect(card('visa', '4242')).toBe('Visa ending in 4242')
    expect(card('amex', '0005')).toBe('American Express ending in 0005')
    expect(card('cartes_bancaires', '1001')).toBe('Cartes Bancaires ending in 1001')
  })
  it('says what is known of a card without a brand or digits', () => {
    expect(card('unknown', '4242')).toBe('Card ending in 4242')
    expect(card(null, '4242')).toBe('Card ending in 4242')
    expect(card('mastercard', null)).toBe('Mastercard')
    expect(card(null, null)).toBe('Card')
  })
  it('names everything else, also what is new at Stripe', () => {
    expect(other('sepa_debit')).toBe('SEPA Direct Debit')
    expect(other('us_bank_account')).toBe('US bank account')
    expect(other('klarna')).toBe('Klarna')
    expect(other('revolut_pay')).toBe('Revolut Pay')
    expect(other('some_new_way')).toBe('Some New Way')
  })
})
