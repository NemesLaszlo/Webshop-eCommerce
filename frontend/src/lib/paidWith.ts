import type { PaidWithDTO } from '@webshop/shared'

/** The words of Stripe whose names cannot be made from the word itself, as "Klarna" and "Revolut Pay" can. */
const NAMES: Partial<Record<string, string>> = {
  amex: 'American Express', diners: 'Diners Club', eftpos_au: 'eftpos', jcb: 'JCB', unionpay: 'UnionPay',
  acss_debit: 'Pre-authorized debit', afterpay_clearpay: 'Afterpay / Clearpay', au_becs_debit: 'BECS Direct Debit', bacs_debit: 'Bacs Direct Debit', blik: 'BLIK', cashapp: 'Cash App Pay',
  customer_balance: 'Bank transfer', eps: 'EPS', ideal: 'iDEAL', mb_way: 'MB WAY', mobilepay: 'MobilePay', nz_bank_account: 'NZ bank account', p24: 'Przelewy24',
  paypal: 'PayPal', sepa_debit: 'SEPA Direct Debit', twint: 'TWINT', us_bank_account: 'US bank account', wechat_pay: 'WeChat Pay',
}
const nameOf = (word: string) => NAMES[word] ?? word.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')

/** "Visa ending in 4242", or only "Klarna" for what is no card. A way to pay that is new at Stripe gets a name made from its word. */
export function paidWithText({ type, brand, last4 }: PaidWithDTO): string {
  const name = nameOf(brand && brand !== 'unknown' ? brand : type)
  return last4 ? `${name} ending in ${last4}` : name
}
