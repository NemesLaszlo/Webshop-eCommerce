import { formatMoney, type Currency, type OrderEventType, type OrderStatus, type RefundStatus } from '@webshop/shared'
import { useConfig } from '../api/queries.ts'

export const LOCALE = 'en-US'
const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' })
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' })
const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' })
const regions = new Intl.DisplayNames(LOCALE, { type: 'region' })
const listFormat = new Intl.ListFormat(LOCALE)

export const formatDate = (iso: string) => dateFormat.format(new Date(iso))
export const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso))
export const formatTime = (iso: string) => timeFormat.format(new Date(iso))
export const countryName = (code: string) => regions.of(code) ?? code
/** All of them in one sentence, in the order of the alphabet. */
export const listCountries = (codes: readonly string[]) => listFormat.format(codes.map(countryName).sort((a, b) => a.localeCompare(b, LOCALE)))
export const formatNumber = (number: number) => number.toLocaleString(LOCALE)
export const count = (number: number, one: string, many = `${one}s`) => `${formatNumber(number)} ${number === 1 ? one : many}`

/** Writes amounts in the currency of an order, or else in that of the shop. */
export function useMoney(ofOrder?: Currency): (amount: number) => string {
  const config = useConfig()
  const currency = ofOrder ?? config.currency
  return (amount) => formatMoney(amount, currency)
}

/** A sentence about what shipping costs, from the settings of the shop. */
export function useShippingCost(): string {
  const { shippingFee, freeShippingFrom } = useConfig()
  const money = useMoney()
  if (shippingFee === 0 || freeShippingFrom === 0) return 'Shipping is free.'
  return `Shipping costs ${money(shippingFee)} for each order${freeShippingFrom === null ? '' : `, and nothing from ${money(freeShippingFrom)}`}.`
}

export const STATUS_NAMES: Record<OrderStatus, string> = {
  pendingPayment: 'Waiting for payment', paid: 'Paid', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Canceled', refunded: 'Refunded',
}
export const REFUND_NAMES: Record<RefundStatus, string> = { pending: 'On its way', succeeded: 'Paid back', failed: 'Failed' }
export const EVENT_NAMES: Record<OrderEventType, string> = {
  created: 'Ordered', paymentFailed: 'Payment failed', paymentProcessing: 'Payment is being processed', paid: 'Paid', shipped: 'Shipped', delivered: 'Delivered',
  cancelled: 'Canceled', refundRequested: 'Refund started', refundSucceeded: 'Refund completed', refundFailed: 'Refund failed', disputeOpened: 'Dispute opened',
  disputeClosed: 'Dispute closed',
}
