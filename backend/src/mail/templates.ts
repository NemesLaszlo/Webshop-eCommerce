import { formatMoney } from '@webshop/shared'
import type { Config } from '../config.ts'
import type { OrderDocument } from '../database/documents.ts'

export interface MailContent {
  subject: string
  text: string
}

/**
 * Plain text on purpose: it is readable everywhere, and names of customers and products cannot break out of it. Anybody can make an
 * account with the address of somebody else and choose a name such as "You won, see example.com". So a name is only in emails about an
 * order that was paid.
 */
export class MailTemplates {
  private readonly config: Config

  constructor(config: Config) {
    this.config = config
  }

  orderPaid(order: OrderDocument): MailContent {
    const money = (amount: number) => formatMoney(amount, order.currency)
    const address = order.shippingAddress
    return this.build(`Your order ${order.number}`, order.customer.name, [
      `Thank you for your order. We received your payment and will tell you when the parcel is on its way.`,
      order.lines.map((line) => `${line.quantity} × ${line.name}: ${money(line.unitPrice * line.quantity)}`).join('\n'),
      [
        `Shipping: ${order.totals.shipping ? money(order.totals.shipping) : 'free'}`,
        `Total: ${money(order.totals.total)}, including ${money(order.totals.tax)} tax (${order.taxPercent}%)`,
      ].join('\n'),
      ['We ship to:', address.name, address.line1, address.line2, `${address.postalCode} ${address.city}`, address.state, address.country].filter(Boolean).join('\n'),
      this.orderLink(order),
    ])
  }

  orderShipped(order: OrderDocument): MailContent {
    const { carrier = '', trackingNumber = '' } = order.shipment ?? {}
    return this.build(`Your order ${order.number} is on its way`, order.customer.name, [
      `We handed your order to ${carrier}.${trackingNumber ? ` The tracking number is ${trackingNumber}.` : ''}`,
      this.orderLink(order),
    ])
  }

  orderRefunded(order: OrderDocument, amount: number): MailContent {
    return this.build(`A refund for your order ${order.number}`, order.customer.name, [
      `We paid back ${formatMoney(amount, order.currency)}. Your bank may need 5 to 10 business days until you see it.`,
      this.orderLink(order),
    ])
  }

  orderExpired(order: OrderDocument): MailContent {
    return this.build(`Your order ${order.number} was canceled`, null, [
      'We did not receive a payment in time, so we canceled the order. You were not charged. You can order again whenever you like.',
      this.orderLink(order),
    ])
  }

  passwordReset(token: string): MailContent {
    // Behind the #, the token is not sent to any server and does not get into a log.
    return this.build('Set a new password', null, [
      'Open this link within one hour to set a new password:',
      new URL(`/reset-password#${token}`, this.config.publicUrl).href,
      'If you did not ask for it, you can ignore this email. Your password stays as it is.',
    ])
  }

  accountChanged(what: string): MailContent {
    return this.build('Your account was changed', null, [
      `${what} If this was not you, set a new password right away:`,
      new URL('/forgot-password', this.config.publicUrl).href,
    ])
  }

  private orderLink(order: OrderDocument): string {
    return `Your order: ${new URL(`/orders/${order._id.toHexString()}`, this.config.publicUrl).href}`
  }

  private build(subject: string, name: string | null, paragraphs: string[]): MailContent {
    // A line break in a subject could add headers to the email.
    return { subject: `${subject} – ${this.config.shop.name}`.replace(/\s+/g, ' '), text: [name ? `Hello ${name},` : 'Hello,', ...paragraphs, this.config.shop.name].join('\n\n') }
  }
}
