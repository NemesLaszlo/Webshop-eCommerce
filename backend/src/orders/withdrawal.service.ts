import { takesWithdrawal, type CloseWithdrawalDTO, type WithdrawByNumberDTO, type WithdrawOrderDTO } from '@webshop/shared'
import type { ClientSession, ObjectId } from 'mongodb'
import type { SignedInUser } from '../accounts/session.service.ts'
import type { Database } from '../database/database.ts'
import type { OrderDocument, OrderWithdrawal } from '../database/documents.ts'
import { Errors } from '../errors.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import type { RateLimiter } from '../shop/rateLimiter.ts'
import { openWithdrawalOf, type OrderStore } from './order.store.ts'

type Statement = Pick<OrderWithdrawal, 'statedAt' | 'name' | 'email' | 'isSignedIn' | 'productIds'>

/**
 * Takes the statements of customers who withdraw from the contract, as Article 11a of Directive 2011/83/EU asks for, and confirms each one by
 * email. A statement moves no money and no stock: an admin pays back with a refund, or closes it. An order keeps all of its statements, and has
 * at most one that is open.
 */
export class WithdrawalService {
  private readonly database: Database
  private readonly store: OrderStore
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter

  constructor(services: { database: Database; store: OrderStore; mails: MailService; templates: MailTemplates; limiter: RateLimiter }) {
    this.database = services.database
    this.store = services.store
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
  }

  /** For somebody who is signed in. The same statement again, while the first one is open, changes nothing. */
  async withdraw(customer: SignedInUser, orderId: ObjectId, input: WithdrawOrderDTO): Promise<OrderDocument> {
    // Before everything that takes time: a period ends at a moment, and this one is in the email.
    const statedAt = new Date()
    await this.limiter.check('withdrawal', customer.id.toHexString())
    await this.store.getOwn(orderId, customer.id)
    return this.store.change(orderId, async (order, session) => {
      const productIds = chosenProducts(order, input.productIds)
      const open = openWithdrawalOf(order)
      if (open && isSameChoice(open.productIds, productIds)) return false
      if (!canBeStated(order)) throw refusalFor(order)
      // The address of today, not that of the order, and not the one from the start of the request.
      const account = await this.database.users.findOne({ _id: customer.id }, { session })
      if (!account) throw Errors.notSignedIn()
      await this.record(order, { statedAt, name: account.name, email: account.email, isSignedIn: true, productIds }, [account.email], session)
    })
  }

  /**
   * For somebody who cannot sign in, such as after the account was deleted or blocked. The caller learns nothing: whoever types the address of
   * somebody else would find out what that person ordered. Only the limit is told, and it counts before the order is looked up.
   */
  async withdrawByNumber({ name, orderNumber, email }: WithdrawByNumberDTO, ip: string): Promise<void> {
    const statedAt = new Date()
    await this.limiter.check('withdrawal', ip)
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

  /** Closes the statement that the admin has read, and no other one. The customer can state a new one afterwards. */
  close(orderId: ObjectId, { statedAt }: CloseWithdrawalDTO, by: string): Promise<OrderDocument> {
    return this.store.change(orderId, (order) => {
      const withdrawal = order.withdrawals?.find((one) => one.statedAt.getTime() === new Date(statedAt).getTime())
      if (!withdrawal) throw Errors.orderWrongStatus('This order has no such withdrawal.')
      if (!withdrawal.isOpen) return false
      Object.assign(withdrawal, { isOpen: false, closedAt: new Date(), closedBy: by })
    })
  }

  /** Everything about a new statement is written here, in the change of the order: there is never a record without its emails, or an email without a record. */
  private async record(order: OrderDocument, statement: Statement, recipients: Iterable<string>, session: ClientSession): Promise<void> {
    const withdrawal: OrderWithdrawal = { ...statement, isOpen: true, closedAt: null, closedBy: null }
    order.withdrawals = [...(order.withdrawals ?? []), withdrawal]
    for (const recipient of recipients) await this.mails.queue(recipient, this.templates.withdrawalReceived(order, withdrawal), session)
  }
}

const canBeStated = (order: OrderDocument): boolean => takesWithdrawal({ status: order.status, withdrawal: order.withdrawals?.at(-1) })

function refusalFor({ status, isPaymentProcessing }: OrderDocument): Error {
  if (status === 'cancelled') return Errors.orderWrongStatus('This order was canceled, so there is nothing to withdraw from.')
  if (status === 'refunded') return Errors.orderWrongStatus('The money of this order went back already.')
  if (isPaymentProcessing) return Errors.orderWrongStatus('Your bank is still working on the payment. To withdraw now, write to us.')
  if (status === 'pendingPayment') return Errors.orderWrongStatus('This order is not paid yet. You can cancel it.')
  // With other items than now. To answer with the open statement would look as if this one had been taken too.
  return Errors.orderWrongStatus('You already withdrew from this order, but not from the same items. The shop is looking at it. To change that, write to us.')
}

/** In the order of the lines. Null when it is all of them. */
function chosenProducts({ lines }: OrderDocument, ids: string[] | null): ObjectId[] | null {
  if (!ids) return null
  const chosen = lines.map(({ productId }) => productId).filter((id) => ids.includes(id.toHexString()))
  if (chosen.length !== ids.length) throw Errors.invalidInput({ productIds: ['This product is not in the order.'] })
  return chosen.length === lines.length ? null : chosen
}

const isSameChoice = (a: ObjectId[] | null, b: ObjectId[] | null): boolean => String(a) === String(b)
