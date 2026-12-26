import type { OverviewDTO, WebhookRefusal } from '@webshop/shared'
import type { ClientSession } from 'mongodb'
import type Stripe from 'stripe'
import type { Database } from '../database/database.ts'
import type { StripeStatusDocument } from '../database/documents.ts'
import type { EventProblem } from '../mail/templates.ts'
import { CHECK_PURPOSE, CLOCK_TOLERANCE } from './stripe.gateway.ts'

const ID = 'webhook'
const DAY = 24 * 60 * 60_000

/** Remembers whether the events of Stripe reach the shop. What is in them is not kept, and a call without a valid signature is no event. */
export class StripeStatus {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  async read(): Promise<Partial<StripeStatusDocument>> {
    return (await this.database.stripeStatus.findOne({ _id: ID })) ?? {}
  }

  /** The shop took this event, whether it had to do something or not. */
  async accept({ type, created, data: { object } }: Stripe.Event): Promise<void> {
    const objectId = 'id' in object && typeof object.id === 'string' ? object.id : null
    const isCheck = object.object === 'payment_intent' && object.metadata.purpose === CHECK_PURPOSE
    // A shop with test keys and without a secret takes events from anybody. A time in the far future would hide for ever that events are missing.
    const eventCreated = new Date(Math.min(toDate(created).getTime(), Date.now() + CLOCK_TOLERANCE))
    await this.database.stripeStatus.updateOne({ _id: ID }, {
      $set: { 'accepted.type': type, 'accepted.objectId': objectId, ...(isCheck && { check: { paymentIntentId: object.id, at: new Date() } }) },
      $max: { 'accepted.at': new Date(), 'accepted.eventCreated': eventCreated },
    }, { upsert: true })
  }

  async refuse(reason: WebhookRefusal, type: string): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: ID }, { $set: { refused: { at: new Date(), reason, type } } }, { upsert: true })
  }

  async setMissed(eventCreated: Date): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: ID }, { $set: { missedAt: eventCreated } }, { upsert: true })
  }

  async setCaughtUp(until: Date): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: ID }, { $set: { caughtUpTo: until }, $min: { watchedSince: until } }, { upsert: true })
  }

  /**
   * Returns true once a day for each kind of problem, for one server. Whatever it is for belongs in the same transaction. Something has to be written here before: the
   * document is not made in a transaction, where two servers could stand in each other's way.
   */
  async claimAlert(kind: EventProblem['kind'], session: ClientSession): Promise<boolean> {
    const field = `alerted.${kind}`
    const isDue = { $or: [{ [field]: { $exists: false } }, { [field]: { $lte: new Date(Date.now() - DAY) } }] }
    const { modifiedCount } = await this.database.stripeStatus.updateOne({ _id: ID, ...isDue }, { $set: { [field]: new Date() } }, { session })
    return modifiedCount === 1
  }

  /** For the overview. A refusal or a missed event does not count any more once a newer event arrived. */
  async summary(): Promise<OverviewDTO['webhook']> {
    const { accepted, refused, missedAt } = await this.read()
    const isRefused = refused && (!accepted || refused.at > accepted.at)
    const isMissed = missedAt && (!accepted || missedAt > accepted.eventCreated)
    return {
      acceptedAt: accepted?.at.toISOString() ?? null,
      refusedAt: isRefused ? refused.at.toISOString() : null,
      refusedReason: isRefused ? refused.reason : null,
      missedAt: isMissed ? missedAt.toISOString() : null,
    }
  }
}

/** Stripe counts in seconds. */
export const toDate = (seconds: number): Date => new Date(seconds * 1_000)
