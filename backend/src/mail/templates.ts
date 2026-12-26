import { formatMoney, toDurationText } from '@webshop/shared'
import type { OrderDocument, PolicyVersionDocument } from '../database/documents.ts'
import type { AccountSettings } from '../settings/accounts.ts'
import { policyLinks, policyParagraphs } from './policyTexts.ts'

export interface MailContent {
  subject: string
  text: string
}

/** Seconds are left out, so an email never promises more time than there is. */
const lasts = (lifetime: number): string => toDurationText(Math.floor(lifetime / 60_000))

/**
 * Plain text on purpose: it is readable everywhere, and names of customers and products cannot break out of it. No email that a
 * stranger can trigger holds a text of theirs. Links for new customers go to any address that somebody types in. An account from before
 * addresses were confirmed can have the address of somebody else, and a name such as "You won, see example.com". So a name is only in
 * emails about an order that was paid. That email also holds what an admin wrote as Terms and Returns.
 */
export class MailTemplates {
  private readonly publicUrl: URL
  private readonly shopName: string
  private readonly settings: AccountSettings

  constructor({ publicUrl, shopName, settings }: { publicUrl: URL; shopName: string; settings: AccountSettings }) {
    this.publicUrl = publicUrl
    this.shopName = shopName
    this.settings = settings
  }

  /** With the texts that the order was placed under. Null when they could not be read. */
  orderPaid(order: OrderDocument, policyTexts: PolicyVersionDocument[] | null): MailContent {
    const money = (amount: number) => formatMoney(amount, order.currency)
    const address = order.shippingAddress
    const policies = policyTexts ? policyParagraphs(policyTexts, this.publicUrl) : policyLinks(order.policies, this.publicUrl)
    return this.build(`Your order ${order.number}`, order.customer.name, [
      `Thank you for your order. We received your payment and will tell you when the parcel is on its way.`,
      order.lines.map((line) => `${line.quantity} × ${line.name}: ${money(line.unitPrice * line.quantity)}`).join('\n'),
      [
        `Shipping: ${order.totals.shipping ? money(order.totals.shipping) : 'free'}`,
        `Total: ${money(order.totals.total)}, including ${money(order.totals.tax)} tax (${order.taxPercent}%)`,
      ].join('\n'),
      ['We ship to:', address.name, address.line1, address.line2, `${address.postalCode} ${address.city}`, address.state, address.country].filter(Boolean).join('\n'),
      this.orderLink(order),
      ...policies,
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

  /** The money does not come through the payment, so the customer would look for it in the wrong place. */
  orderRefundedOutside(order: OrderDocument, amount: number): MailContent {
    return this.build(`A refund for your order ${order.number}`, order.customer.name, [
      `${formatMoney(amount, order.currency)} goes back to you another way, not through your payment.`,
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
    return this.build('Set a new password', null, [
      `Open this link within ${lasts(this.settings.resetLinkLifetime)} to set a new password:`,
      this.tokenLink('/reset-password', token),
      'If you did not ask for it, you can ignore this email. Your password stays as it is.',
    ])
  }

  confirmRegistration(token: string): MailContent {
    return this.build('Confirm your email address', null, [
      `Open this link within ${lasts(this.settings.emailLinkLifetime)} to finish your account:`,
      this.tokenLink('/register/confirm', token),
      'If you did not ask for it, you can ignore this email. There is no account without the link.',
    ])
  }

  /** To an address that has an account, when somebody wants to register with it or to change another account to it. */
  alreadyRegistered(): MailContent {
    return this.build('You already have an account', null, [
      'Somebody asked to use this email address for an account. It already has one, so nothing has changed. If it was you, sign in:',
      new URL('/login', this.publicUrl).href,
      'If you forgot your password, set a new one:',
      new URL('/forgot-password', this.publicUrl).href,
      'If it was not you, you can ignore this email.',
    ])
  }

  /** To the new address. */
  confirmNewEmail(token: string): MailContent {
    return this.build('Confirm your new email address', null, [
      `Open this link within ${lasts(this.settings.emailLinkLifetime)} to use this email address for your account. You need the password of the account:`,
      this.tokenLink('/confirm-email', token),
      'If you did not ask for it, you can ignore this email. Nothing changes without the link.',
    ])
  }

  /** To the old address. The same words when the new one is taken, or whoever asked could read here who has an account. */
  emailChangeRequested(newEmail: string): MailContent {
    return this.build('A new email address for your account', null, [
      `Somebody who knows your password asked to change the email address of your account to ${newEmail}. It only changes after it is confirmed there.`,
      'If this was not you, set a new password right away. Then the address stays as it is:',
      new URL('/forgot-password', this.publicUrl).href,
    ])
  }

  /** To the old address. No advice to set a new password: the link for that would go to the new one. */
  emailChanged(newEmail: string): MailContent {
    return this.build('Your email address was changed', null, [
      `The email address of your account is now ${newEmail}. You cannot sign in with this one any more.`,
      'If this was not you, please contact the shop.',
    ])
  }

  accountChanged(what: string): MailContent {
    return this.build('Your account was changed', null, [
      `${what} If this was not you, set a new password right away:`,
      new URL('/forgot-password', this.publicUrl).href,
    ])
  }

  /** Behind the #, the token is not sent to any server and does not get into a log. */
  private tokenLink(path: string, token: string): string {
    return new URL(`${path}#${token}`, this.publicUrl).href
  }

  private orderLink(order: OrderDocument): string {
    return `Your order: ${new URL(`/orders/${order._id.toHexString()}`, this.publicUrl).href}`
  }

  private build(subject: string, name: string | null, paragraphs: string[]): MailContent {
    // A line break in a subject could add headers to the email.
    return { subject: `${subject} – ${this.shopName}`.replace(/\s+/g, ' '), text: [name ? `Hello ${name},` : 'Hello,', ...paragraphs, this.shopName].join('\n\n') }
  }
}
