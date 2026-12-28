import type { ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { AppError } from '../../errors.ts'
import type { OrderDocument } from '../../models/orders/order.document.ts'
import type { PaymentService } from '../payments/payment.service.ts'
import { stripeProblemOf, wordsOf, type StripeGateway, type StripeProblem } from '../payments/stripe.gateway.ts'
import { IS_TEST_ORDER, type OrderStore } from './order.store.ts'

/** Why an order stays. */
type Reason = 'live' | 'unpaid' | 'unknown' | 'otherAccount' | 'atBank' | 'changed'

/** The orders are named by their numbers. */
export interface TestOrderReport {
  isReal: boolean
  /** The command ran with live keys. */
  isLive: boolean
  deleted: string[]
  /** Those of them whose goods go back into the stock. */
  restocked: string[]
  kept: Record<Reason, string[]>
  /** The orders that are marked as real ones. Nothing is asked about them. */
  realCount: number
  /** A question to Stripe failed, so the rest was not looked at. */
  isInterrupted: boolean
  /** What Stripe said then. Null when it was not Stripe. */
  problem: StripeProblem | null
}

/**
 * Deletes the orders that were made with test keys and those of the demo data, for a shop that starts to take real money. An order with a
 * payment can only go when Stripe says that it is a test, or when live keys do not know it and it is marked as a test. Whatever is not clear stays. Each order is a step of its own,
 * so a run that was stopped can be started again.
 */
export class TestOrderService {
  private readonly database: Database
  private readonly gateway: StripeGateway
  private readonly payments: PaymentService
  private readonly store: OrderStore

  constructor(services: { database: Database; gateway: StripeGateway; payments: PaymentService; store: OrderStore }) {
    this.database = services.database
    this.gateway = services.gateway
    this.payments = services.payments
    this.store = services.store
  }

  /** Without `isReal`, it only tells what it would do. */
  async delete(isReal: boolean): Promise<TestOrderReport> {
    const kept: TestOrderReport['kept'] = { live: [], unpaid: [], unknown: [], otherAccount: [], atBank: [], changed: [] }
    const realCount = await this.database.orders.countDocuments({ isLive: true })
    const report: TestOrderReport = { isReal, deleted: [], restocked: [], kept, realCount, isLive: this.gateway.isLive, isInterrupted: false, problem: null }
    // The real orders of a shop can be many, and nothing is asked about them.
    const orders = await this.database.orders.find({ isLive: { $ne: true } }).sort({ _id: 1 }).toArray()
    try {
      for (const order of orders) {
        const reason = await this.handle(order, isReal)
        if (reason) kept[reason].push(order.number)
        else {
          report.deleted.push(order.number)
          if (hasGoods(order)) report.restocked.push(order.number)
        }
      }
    } catch (error) {
      if (!(error instanceof AppError && error.code === 'payment.unavailable')) throw error
      Object.assign(report, { isInterrupted: true, problem: stripeProblemOf(error) })
    }
    return report
  }

  /** Null when the order is deleted, or would be. */
  private async handle(order: OrderDocument, isReal: boolean): Promise<Reason | null> {
    try {
      return await this.reasonToKeep(order, isReal) ?? (isReal ? await this.deleteOne(order._id) : null)
    } catch (error) {
      // Another run of the command was faster.
      if (error instanceof AppError && error.code === 'order.not_found') return 'changed'
      throw error
    }
  }

  /** Null for a test order. What Stripe says about the mode counts more than what is stored, and corrects it. */
  private async reasonToKeep({ _id, status, isLive, paymentIntentId, paidAt }: OrderDocument, isReal: boolean): Promise<Reason | null> {
    // Only the demo data has orders that are paid without a payment.
    if (!paymentIntentId) return paidAt ? null : 'unpaid'
    const intent = await this.gateway.getIntent(paymentIntentId)
    if (!intent) {
      if (isLive !== false) return 'unknown'
      // Live keys do not know a test payment, so this fits. Test keys know those of their account, so here something is wrong.
      return this.gateway.isLive ? null : 'otherAccount'
    }
    if (isReal && isLive !== intent.livemode) await this.store.change(_id, (order) => { order.isLive = intent.livemode })
    if (intent.livemode) return 'live'
    return status === 'pendingPayment' && intent.status === 'processing' ? 'atBank' : null
  }

  /** Returns null when the order is gone, or why it is still there. */
  private async deleteOne(_id: ObjectId): Promise<Reason | null> {
    // Nobody can pay any more after that, and the goods are back.
    const { status } = await this.payments.closeUnpaid(_id, 'shop', { note: 'The test order is deleted.' })
    if (status === 'pendingPayment') return 'atBank'
    return this.database.transaction(async (session) => {
      const order = await this.database.orders.findOneAndDelete({ _id, status: { $ne: 'pendingPayment' }, ...IS_TEST_ORDER }, { session })
      if (!order) return 'changed'
      // Only now it is certain whether a job or an admin has returned the goods in the meantime.
      if (hasGoods(order)) await this.store.returnStock(order.lines, session)
      return null
    })
  }
}

/** Its goods are neither with the customer nor in the stock. */
const hasGoods = ({ isRestocked, shipment }: Pick<OrderDocument, 'isRestocked' | 'shipment'>): boolean => !isRestocked && !shipment

const REASONS: Record<Reason, string> = {
  live: 'Stripe says that their payments are for real money.',
  unpaid: 'Nobody opened a payment for them.',
  unknown: 'Stripe does not know their payments with these keys, so they can be real ones. If they are tests, run this once with the test keys they were made with.',
  otherAccount: 'They are marked as tests, but these test keys do not know their payments. Run this with the keys they were made with, or with the live keys of the shop.',
  atBank: 'A bank is working on the payment. Run this again when it is done.',
  changed: 'They changed at the same moment. Run this again.',
}

/** Why the run stopped, and what to do. Never the message of Stripe, which can repeat a part of the key. */
function interruptionOf(problem: StripeProblem | null): string {
  const words = problem ? ` (${wordsOf(problem)})` : ''
  if (problem?.type === 'StripeAuthenticationError') return `Stripe does not accept STRIPE_SECRET_KEY${words}. Copy it again from the Stripe Dashboard, then run this again.`
  if (problem?.type === 'StripePermissionError') return `The key in STRIPE_SECRET_KEY lacks a right${words}. It needs "Payment Intents" (write). Change it in the Stripe Dashboard, then run this again.`
  return `Stripe did not answer as expected${words}. Run this again later.`
}

/** For whoever ran the command. It names no customer. */
export function describe({ isReal, isLive, deleted, restocked, kept, realCount, isInterrupted, problem }: TestOrderReport): string[] {
  const will = isReal ? 'Deleted' : 'Would delete'
  const lines = [`STRIPE_SECRET_KEY is a ${isLive ? 'live' : 'test'} key.`]
  lines.push(deleted.length ? `${will} ${deleted.length} test and demo orders: ${deleted.join(', ')}` : isReal ? 'Nothing was deleted.' : 'There is nothing to delete.')
  if (restocked.length) lines.push(`${isReal ? 'Returned' : 'Would return'} the goods of ${restocked.length} of them to the stock: ${restocked.join(', ')}`)
  for (const [reason, numbers] of Object.entries(kept) as [Reason, string[]][]) {
    if (numbers.length) lines.push(`Kept ${numbers.length}: ${numbers.join(', ')}. ${REASONS[reason]}`)
  }
  if (realCount) lines.push(`Kept ${realCount} that were paid with real money, or could be.`)
  if (isInterrupted) lines.push(`The other orders were not looked at. ${interruptionOf(problem)}`)
  if (!isReal && deleted.length) lines.push('Nothing has changed yet. Make a backup, then run this again with --yes. It cannot be undone.')
  return lines
}
