import { takesWithdrawal, type CloseWithdrawalDTO, type WithdrawByNumberDTO, type WithdrawOrderDTO } from '@webshop/shared'
import type { ClientSession, ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { OrderDocument, OrderWithdrawal } from '../../models/orders/order.document.ts'
import type { SignedInUser } from '../accounts/session.service.ts'
import type { RateLimiter } from '../limits/rateLimiter.ts'
import type { AlertService } from '../mail/alert.service.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { restOf } from '../payments/orderMoney.ts'
import { openWithdrawalOf, withdrawalRequestOf, type OrderStore } from './order.store.ts'

type Statement = Pick<OrderWithdrawal, 'statedAt' | 'name' | 'email' | 'isSignedIn' | 'productIds'>

/**
 * Takes the statements of customers who withdraw from the contract, and confirms each one by email. It is made for the withdrawal function of
 * Article 11a of Directive 2011/83/EU. A statement moves no money and no stock: an admin pays back with a refund, or closes it. An order keeps all
 * of its statements, and has at most one that is open: one that adds items replaces it and holds the items of both.
 */
export class WithdrawalService {
  private readonly database: Database
  private readonly store: OrderStore
  private readonly alerts: AlertService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter

  constructor(services: {
    database: Database; store: OrderStore; alerts: AlertService; mails: MailService; templates: MailTemplates; limiter: RateLimiter
  }) {
    this.database = services.database
    this.store = services.store
    this.alerts = services.alerts
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
  }

  /** For somebody who is signed in. While a statement is open, one that adds nothing to it changes nothing. */
  async withdraw(customer: SignedInUser, orderId: ObjectId, input: WithdrawOrderDTO): Promise<OrderDocument> {
    // Before everything that takes time: a period ends at a moment, and this one is in the email.
    const statedAt = new Date()
    await this.limiter.check('withdrawal', customer.id.toHexString())
    await this.store.getOwn(orderId, customer.id)
    return this.store.change(orderId, async (order, session) => {
      const open = openWithdrawalOf(order)
      const productIds = chosenProducts(order, input.productIds, open)
      // The items of the open one are always among them, so the number is enough.
      if (open && open.productIds?.length === productIds?.length) return false
      if (!canBeStated(order)) throw refusalFor(order)
      // The address of today, not that of the order, and not the one from the start of the request.
      const account = await this.database.users.findOne({ _id: customer.id }, { session })
      if (!account) throw Errors.notSignedIn()
      await this.record(order, { statedAt, name: account.name, email: account.email, isSignedIn: true, productIds }, [account.email], session)
    })
  }

  /**
   * For somebody who cannot sign in, such as after the account was deleted or blocked. The caller learns nothing: whoever types the address of
   * somebody else would find out what that person ordered. Only the limits are told, and they count before the order is looked up.
   */
  async withdrawByNumber({ name, orderNumber, email }: WithdrawByNumberDTO, ip: string): Promise<void> {
    const statedAt = new Date()
    await this.limiter.check('withdrawal', ip)
    // After the network, so that one that is stopped does not use up the tries of the customer.
    await this.limiter.check('withdrawalMailbox', email)
    const found = await this.database.orders.findOne({ number: orderNumber }, { projection: { _id: 1 } })
    if (!found) return
    await this.store.change(found._id, async (order, session) => {
      const account = await this.database.users.findOne({ _id: order.customer.id }, { session })
      const isCustomer = email === order.customer.email || email === account?.email
      if (!isCustomer || !canBeStated(order)) return false
      // The account may have another address than the order. Its owner always hears of it.
      const recipients = new Set([email, account?.email ?? email])
      await this.record(order, { statedAt, name, email, isSignedIn: false, productIds: null }, recipients, session)
    })
  }

  /** Closes the statement that the admin has read, and no other one, also when a newer one replaced it. The customer can state a new one afterwards. */
  close(orderId: ObjectId, { statedAt }: CloseWithdrawalDTO, by: string): Promise<OrderDocument> {
    return this.store.change(orderId, (order) => {
      // The last one, because two can have the same time, and only the last can be open.
      const withdrawal = order.withdrawals?.findLast((one) => one.statedAt.getTime() === new Date(statedAt).getTime())
      if (!withdrawal) throw Errors.orderWrongStatus('This order has no such withdrawal.')
      if (!withdrawal.isOpen) return false
      Object.assign(withdrawal, { isOpen: false, closedAt: new Date(), closedBy: by })
    })
  }

  /** Everything about a new statement is written here, in the change of the order: there is never a record without its emails, or an email without a record. */
  private async record(order: OrderDocument, statement: Statement, recipients: Iterable<string>, session: ClientSession): Promise<void> {
    const earlier = withdrawalRequestOf(order)
    const replaced = openWithdrawalOf(order)
    if (replaced) Object.assign(replaced, { isOpen: false, closedAt: new Date() })
    const withdrawal: OrderWithdrawal = { ...statement, isOpen: true, closedAt: null, closedBy: null }
    order.withdrawals = [...(order.withdrawals ?? []), withdrawal]
    for (const recipient of recipients) await this.mails.queue(recipient, this.templates.withdrawalReceived(order, withdrawal, earlier), session)
    await this.alerts.aboutOrder('withdrawal', order, restOf(order), session)
  }
}

const canBeStated = (order: OrderDocument): boolean => takesWithdrawal({ status: order.status, withdrawal: order.withdrawals?.at(-1) })

function refusalFor({ status, isPaymentProcessing }: OrderDocument): Error {
  if (status === 'cancelled') return Errors.orderWrongStatus('This order was canceled, so there is nothing to withdraw from.')
  if (status === 'refunded') return Errors.orderWrongStatus('The money of this order went back already.')
  if (isPaymentProcessing) return Errors.orderWrongStatus('Your bank is still working on the payment. To withdraw now, write to us.')
  return Errors.orderWrongStatus('This order is not paid yet. You can cancel it.')
}

/** The chosen items and those of the open statement, so nothing that was withdrawn can get lost. In the order of the lines. Null when it is all of them. */
function chosenProducts({ lines }: OrderDocument, ids: string[] | null, open: OrderWithdrawal | undefined): ObjectId[] | null {
  const products = lines.map(({ productId }) => productId)
  if (ids?.some((id) => !products.some((product) => product.equals(id)))) throw Errors.invalidInput({ productIds: ['This product is not in the order.'] })
  if (!ids || open?.productIds === null) return null
  const wanted = new Set([...ids, ...(open?.productIds ?? []).map(String)])
  const chosen = products.filter((id) => wanted.has(id.toHexString()))
  return chosen.length === lines.length ? null : chosen
}
