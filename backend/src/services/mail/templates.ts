import { formatMoney, toDurationText, WITHDRAWAL_PAYBACK_DAYS } from '@webshop/shared'
import type { ObjectId } from 'mongodb'
import type { OrderDocument, OrderWithdrawal } from '../../models/orders/order.document.ts'
import type { PolicyVersionDocument } from '../../models/policies/policyVersion.document.ts'
import type { AccountSettings } from '../../settings/accounts.ts'
import { dateFormat, linkTo, policyLinks, policyParagraphs } from './policyTexts.ts'

export interface MailContent {
  subject: string
  text: string
}

/** What a person has to look at, because the shop cannot settle it alone. */
const ORDER_ALERTS = {
  refundFailed: {
    subject: 'A refund failed',
    text: (order: string, amount: string) =>
      `A refund of ${amount} for the order ${order} failed. The customer may still wait for this money. Read the history of the order, then start a new refund or pay it back another way.`,
  },
  latePayment: {
    subject: 'A payment for a canceled order',
    text: (order: string, amount: string) => `A payment arrived for the order ${order}, which was canceled before. The shop pays ${amount} back.`,
  },
  unknownPayment: {
    subject: 'Stripe does not know a payment',
    text: (order: string, amount: string) =>
      `Stripe does not know the payment of the order ${order} about ${amount}, so the shop canceled the order. The keys may belong to another account than the payment.`,
  },
  wrongAmount: {
    subject: 'A payment with a wrong amount',
    text: (order: string, amount: string) =>
      `Stripe has a payment for the order ${order} with another amount or currency than its total of ${amount}. The order does not become paid. Look at the payment in the Stripe Dashboard.`,
  },
  refundMismatch: {
    subject: 'A refund that does not fit',
    text: (order: string, amount: string) =>
      `Stripe reports a refund of ${amount} for the order ${order} that does not fit what the shop has written down. Look at the payment in the Stripe Dashboard before you pay anything back.`,
  },
  withdrawal: {
    subject: 'A customer withdrew',
    text: (order: string, amount: string) =>
      `A customer withdrew from the order ${order} or from a part of it. ${amount} of the payment is left. Pay back or close the request within ${WITHDRAWAL_PAYBACK_DAYS} days, which count from the first statement when the customer adds items.`,
  },
}
export type OrderAlert = keyof typeof ORDER_ALERTS

/** Why the events of Stripe do not do their work. */
export type EventProblem = { kind: 'thin' } | { kind: 'missed'; at: Date } | { kind: 'away'; since: Date; until: Date }

const toMinute = (date: Date): string => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** With the letters UTC, because the server does not know the time zone of the customer. */
const momentFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeStyle: 'long', timeZone: 'UTC' })

/** Seconds are left out, so an email never promises more time than there is. */
const lasts = (lifetime: number): string => toDurationText(Math.floor(lifetime / 60_000))

/**
 * Plain text on purpose: it is readable everywhere, and names of customers and products cannot break out of it. No email that a
 * stranger can trigger holds a text of theirs. Links for new customers go to any address that somebody types in. An account from before
 * addresses were confirmed can have the address of somebody else, and a name such as "You won, see example.com". So a name is only in
 * emails about an order that was paid. That email also holds what an admin wrote as Terms and Returns.
 *
 * `withdrawalReceived` is the one email with a text that a stranger may have typed, because it has to repeat the statement. It only goes to the
 * customer of the order, for the form also to the address of the account when it differs, once for each statement. It says where the name comes
 * from, and `withdrawByNumberDTO` lets no link into it.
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

  /**
   * Confirms that the statement arrived, with its content and its time, and nothing else. Whether the customer has the right is for an admin to say.
   * `earlier` are the statements that this one adds to, the first one first. It repeats their items, which were withdrawn at another time.
   */
  withdrawalReceived(order: OrderDocument, { statedAt, name, email, isSignedIn, productIds }: OrderWithdrawal, earlier: OrderWithdrawal[]): MailContent {
    const itemsOf = (ids: ObjectId[]) =>
      order.lines.filter(({ productId }) => ids.some((id) => id.equals(productId))).map((line) => `${line.quantity} × ${line.name}`)
    const before = earlier.map((one, index) => {
      const known = earlier[index - 1]?.productIds ?? []
      const added = (one.productIds ?? []).filter((id) => !known.some((other) => other.equals(id)))
      return `You already withdrew from ${itemsOf(added).join(', ')} on ${momentFormat.format(one.statedAt)}.`
    })
    const returns = order.policies?.returns
    return this.build(`We received your withdrawal from order ${order.number}`, null, [
      `We received your withdrawal from the contract on ${momentFormat.format(statedAt)}.`,
      [
        'Your statement:',
        `${isSignedIn ? 'Name of the account' : 'Name given in the form'}: ${name}`,
        `Order: ${order.number} of ${dateFormat.format(order.createdAt)}`,
        ...(productIds ? ['Withdrawn from:', ...itemsOf(productIds)] : ['Withdrawn from: the whole order']),
        `Confirmation sent to: ${email}`,
      ].join('\n'),
      ...(before.length ? [before.join(' ')] : []),
      'Keep this email. It confirms that your statement arrived.\nIf this was not you, or it was a mistake, please contact the shop right away.',
      ...(returns ? [`How returns work, in the version of your order: ${linkTo('returns', returns, this.publicUrl)}`] : []),
      this.orderLink(order),
    ])
  }

  orderExpired(order: OrderDocument): MailContent {
    return this.build(`Your order ${order.number} was canceled`, null, [
      'We did not receive a payment in time, so we canceled the order. You were not charged. You can order again whenever you like.',
      this.orderLink(order),
    ])
  }

  /** To whoever looks after the shop. It says nothing about the customer: this mailbox can be a shared one, and the page of the order has it all. */
  orderAlert(kind: OrderAlert, order: OrderDocument, amount: number): MailContent {
    const { subject, text } = ORDER_ALERTS[kind]
    return this.build(`${subject}: order ${order.number}`, null, [
      text(order.number, formatMoney(amount, order.currency)),
      `The order: ${new URL(`/admin/orders/${order._id.toHexString()}`, this.publicUrl).href}`,
    ])
  }

  eventAlert(problem: EventProblem): MailContent {
    return this.build('The events of Stripe need a look', null, [
      problem.kind === 'thin'
        ? 'Stripe sends its events with the payload style Thin, which the shop cannot read. Make the webhook endpoint again in the Stripe Dashboard, with the payload style Snapshot.'
        : problem.kind === 'missed'
          ? `Stripe has an event from ${toMinute(problem.at)} that the shop did not get from the webhook, or could not handle. Look at the webhook endpoint in the Stripe Dashboard, which `
            + 'shows each try and its answer, and at STRIPE_WEBHOOK_SECRET.'
          : `The shop has not asked Stripe for its events since ${toMinute(problem.since)}, and Stripe keeps them for only 30 days. Look in the Stripe Dashboard at the payments, `
            + `refunds and disputes from then until ${toMinute(problem.until)}. The shop looks at everything after that by itself.`,
      'There is at most one email a day about this problem.',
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
