import type { Filter } from 'mongodb'
import type Stripe from 'stripe'
import { isDatabaseAway, type Database } from '../../database/database.ts'
import type { Logger } from '../../log.ts'
import type { OrderDocument } from '../../models/orders/order.document.ts'
import type { AlertService } from '../mail/alert.service.ts'
import { HANDLED_EVENTS, isHandled, type HandledEvent, type PaymentService } from './payment.service.ts'
import { CLOCK_TOLERANCE, clockProblemOf, isMissingRight, isTemporary, stripeProblemOf, type StripeGateway } from './stripe.gateway.ts'
import { toDate, type StripeStatus } from './stripeStatus.ts'

const MINUTE = 60_000
/** Covers a clock that is a little off. With one that is further off, a run ends before it changes anything. */
const OVERLAP = CLOCK_TOLERANCE
/** An event that the webhook did not bring for so long counts as missed. */
const LATE = 15 * MINUTE
const KEPT_BY_STRIPE = 30 * 24 * 60 * MINUTE
/** With one fault, only this object can be the reason, and the others still get their turn. With two in a row, Stripe or the database is away. */
const MAX_FAULTS_IN_A_ROW = 2

/** The payment comes first, so that an order is paid before money goes back. */
const KINDS = ['payment_intent', 'refund', 'dispute'] as const
type Kind = (typeof KINDS)[number]
/** The names in the Stripe Dashboard, for a restricted key. */
const RIGHTS: Record<Kind, string> = { payment_intent: 'Payment Intents', refund: 'Charges and Refunds', dispute: 'Disputes' }

/** The payments whose order waits for them, or was canceled and has to pay them back. Every other one changes nothing any more. */
export const openPayments = (ids: string[]): Filter<OrderDocument> => ({ paymentIntentId: { $in: ids }, status: { $in: ['pendingPayment', 'cancelled'] } })

/**
 * Asks Stripe what happened since the last time, for the case that the webhook did not bring it. It gives each event to the same place as the
 * webhook, which reads the state from Stripe. So an event that came already changes nothing.
 */
export class EventCatchUpService {
  private readonly database: Database
  private readonly gateway: StripeGateway
  private readonly payments: PaymentService
  private readonly stripeStatus: StripeStatus
  private readonly alerts: AlertService
  private readonly isOnline: boolean
  private readonly log: Logger

  constructor(services: {
    database: Database
    gateway: StripeGateway
    payments: PaymentService
    stripeStatus: StripeStatus
    alerts: AlertService
    isOnline: boolean
    log: Logger
  }) {
    this.database = services.database
    this.gateway = services.gateway
    this.payments = services.payments
    this.stripeStatus = services.stripeStatus
    this.alerts = services.alerts
    this.isOnline = services.isOnline
    this.log = services.log
  }

  /**
   * What could not be asked because Stripe or the database was away is asked again in the next run. It throws when the clock of this server is wrong,
   * because the events between the two times would be lost.
   */
  async run(): Promise<void> {
    const startedAt = Date.now()
    const oldest = startedAt - KEPT_BY_STRIPE
    const { caughtUpTo, watchedSince } = await this.stripeStatus.read()
    const lastRun = caughtUpTo ?? await this.stripeStatus.caughtUpBefore()
    const from = caughtUpTo ? Math.max(oldest, Math.min(caughtUpTo.getTime(), startedAt) - OVERLAP) : oldest
    // Before everything else, because it finds out whether the clock is right.
    const found = await this.list(from, startedAt)
    const isAwayTooLong = lastRun !== undefined && lastRun.getTime() < oldest
    if (isAwayTooLong) {
      this.log.error({ since: lastRun, until: new Date(oldest) }, 'Stripe was not asked for so long that it has forgotten events. Look at that time in the Stripe Dashboard')
      await this.alerts.aboutEvents({ kind: 'away', since: lastRun, until: new Date(oldest) })
    }
    if (!found) return
    if (watchedSince && found.newestLate && found.newestLate > watchedSince) await this.checkWebhook(found.newestLate)
    if (await this.apply(found.events)) await this.stripeStatus.setCaughtUp(new Date(startedAt))
  }

  /**
   * One event for each object, because what changed is read from the object. Null when Stripe did not tell. The list goes back further than `from`:
   * an event that was too young in the last run to count as missed has to be looked at once more.
   */
  private async list(from: number, now: number): Promise<{ events: HandledEvent[]; newestLate: Date | null } | null> {
    const byObject = new Map<string, HandledEvent>()
    let newestLate: Date | null = null
    const collect = (event: Stripe.Event) => {
      const created = toDate(event.created)
      if (created.getTime() < now - LATE && (!newestLate || created > newestLate)) newestLate = created
      if (created.getTime() < from || !isHandled(event)) return
      byObject.set(event.data.object.id, event)
    }
    let clockLead: number
    try {
      clockLead = await this.gateway.forEachEvent(HANDLED_EVENTS, new Date(Math.max(now - KEPT_BY_STRIPE, from - LATE)), collect)
    } catch (error) {
      if (isMissingRight(error)) this.log.warn('The Stripe key lacks the right "Events: read", so the shop cannot find out what the webhook did not bring')
      else if (isTemporary(error)) this.log.warn(stripeProblemOf(error), 'Stripe did not tell its events. The shop asks again')
      else throw error
      return null
    }
    const wrongClock = clockProblemOf(clockLead)
    if (wrongClock) throw new Error(`${wrongClock} Until then, the shop does not look for events that the webhook did not bring`)
    return { events: await this.withoutDone([...byObject.values()]), newestLate }
  }

  /** Without payments of orders that are over, and those of another system that uses the same Stripe account. */
  private async withoutDone(events: HandledEvent[]): Promise<HandledEvent[]> {
    const ids = events.filter(({ data }) => data.object.object === 'payment_intent').map(({ data }) => data.object.id)
    const open = new Set(await this.database.orders.distinct('paymentIntentId', openPayments(ids)))
    return events.filter(({ data }) => data.object.object !== 'payment_intent' || open.has(data.object.id))
  }

  /**
   * It compares two times of Stripe. The clock of this server only decides what is late, and it is right enough for that when this runs. A shop that is
   * not online has no webhook, or one that comes and goes.
   */
  private async checkWebhook(newestLate: Date): Promise<void> {
    if (!this.isOnline) return
    const { accepted } = await this.stripeStatus.read()
    if (accepted && accepted.eventCreated >= newestLate) return
    this.log.warn({ eventCreated: newestLate }, 'Stripe has an event that the webhook did not bring. Look at the endpoint in the Stripe Dashboard, and at STRIPE_WEBHOOK_SECRET')
    await this.stripeStatus.setMissed(newestLate)
    await this.alerts.aboutEvents({ kind: 'missed', at: newestLate })
  }

  /** Returns whether everything had its turn. One that fails for good counts too: asking again would not help, and it must not stop the others. */
  private async apply(events: HandledEvent[]): Promise<boolean> {
    let isComplete = true
    let faultsInARow = 0
    const missingRights = new Set<Kind>()
    for (const kind of KINDS) {
      for (const event of events.filter(({ data }) => data.object.object === kind)) {
        try {
          await this.payments.handleEvent(event)
          faultsInARow = 0
        } catch (error) {
          const details = { type: event.type, eventId: event.id, ...(stripeProblemOf(error) ?? { err: error }) }
          if (isTemporary(error) || isDatabaseAway(error)) {
            this.log.warn(details, 'An event of Stripe could not be looked at now. The next run tries it again')
            isComplete = false
            if (++faultsInARow === MAX_FAULTS_IN_A_ROW) return false
            continue
          }
          faultsInARow = 0
          if (!isMissingRight(error)) this.log.error(details, 'An event of Stripe could not be handled. Look at its object in the Stripe Dashboard')
          else if (!missingRights.has(kind)) {
            missingRights.add(kind)
            this.log.warn(`The Stripe key lacks the right "${RIGHTS[kind]}", so the shop does not hear of some changes`)
          }
        }
      }
    }
    return isComplete
  }
}
