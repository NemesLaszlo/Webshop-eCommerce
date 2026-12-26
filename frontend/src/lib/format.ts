import { formatMoney, type Currency, type OrderEventType, type OrderStatus, type RefundStatus } from '@webshop/shared'
import { useConfig } from '../api/queries.ts'

export const LOCALE = 'en-US'
const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' })
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' })
const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' })
const regions = new Intl.DisplayNames(LOCALE, { type: 'region' })

export const formatDate = (iso: string) => dateFormat.format(new Date(iso))
export const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso))
export const formatTime = (iso: string) => timeFormat.format(new Date(iso))
export const countryName = (code: string) => regions.of(code) ?? code
export const formatNumber = (number: number) => number.toLocaleString(LOCALE)
export const count = (number: number, one: string, many = `${one}s`) => `${formatNumber(number)} ${number === 1 ? one : many}`

/** Writes amounts in the currency of an order, or else in that of the shop. */
export function useMoney(ofOrder?: Currency): (amount: number) => string {
  const config = useConfig()
  const currency = ofOrder ?? config.currency
  return (amount) => formatMoney(amount, currency)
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
