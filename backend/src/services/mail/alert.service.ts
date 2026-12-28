import type { ClientSession } from 'mongodb'
import type { Database } from '../../database/database.ts'
import type { OrderDocument } from '../../models/orders/order.document.ts'
import type { StripeStatus } from '../payments/stripeStatus.ts'
import type { MailService } from './mail.service.ts'
import type { EventProblem, MailTemplates, OrderAlert } from './templates.ts'

/**
 * Writes an email to whoever looks after the shop when money needs a person. An alert is queued in the change that it tells about, and each of
 * these changes happens only once, so nothing has to remember what was sent. Without `SHOP_ALERT_EMAIL`, it does nothing.
 */
export class AlertService {
  private readonly database: Database
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly stripeStatus: StripeStatus
  private readonly address: string | null

  constructor(services: { database: Database; mails: MailService; templates: MailTemplates; stripeStatus: StripeStatus; address: string | null }) {
    this.database = services.database
    this.mails = services.mails
    this.templates = services.templates
    this.stripeStatus = services.stripeStatus
    this.address = services.address
  }

  /** The session is that of the change. */
  async aboutOrder(kind: OrderAlert, order: OrderDocument, amount: number, session: ClientSession): Promise<void> {
    if (this.address) await this.mails.queue(this.address, this.templates.orderAlert(kind, order, amount), session)
  }

  /** At most once a day for each kind of problem. */
  async aboutEvents(problem: EventProblem): Promise<void> {
    const { address } = this
    if (!address) return
    await this.stripeStatus.prepare()
    await this.database.transaction(async (session) => {
      if (await this.stripeStatus.claimAlert(problem.kind, session)) await this.mails.queue(address, this.templates.eventAlert(problem), session)
    })
  }
}
