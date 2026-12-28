import type { OverviewDTO, WebhookRefusal } from '@webshop/shared'
import type { ClientSession } from 'mongodb'
import type Stripe from 'stripe'
import type { Database } from '../../database/database.ts'
import type { StripeStatusDocument } from '../../models/payments/stripeStatus.document.ts'
import type { EventProblem } from '../mail/templates.ts'
import { CHECK_PURPOSE, CLOCK_TOLERANCE } from './stripe.gateway.ts'

/** The document of the version before, for the keys of both modes. */
const BEFORE = 'webhook'
const DAY = 24 * 60 * 60_000

/**
 * Remembers whether the events of Stripe reach the shop. What is in them is not kept, and a call without a valid signature is no event. Each mode of
 * the keys has a document of its own: a live shop that ran on test keys for a while goes on where it stopped, and no event of a test hides a missing one.
 */
export class StripeStatus {
  private readonly database: Database
  private readonly id: 'live' | 'test'

  /** `isLive`: the shop runs with live keys. */
  constructor(database: Database, isLive: boolean) {
    this.database = database
    this.id = isLive ? 'live' : 'test'
  }

  async read(): Promise<Partial<StripeStatusDocument>> {
    return (await this.database.stripeStatus.findOne({ _id: this.id })) ?? {}
  }

  /**
   * How far the version before looked, with the keys of a mode that it did not write down. So it says how long nobody asked, but not where to go on.
   * Undefined once this version looked at everything itself.
   */
  async caughtUpBefore(): Promise<Date | undefined> {
    return (await this.database.stripeStatus.findOne({ _id: BEFORE }))?.caughtUpTo
  }

  /** The shop took this event, whether it had to do something or not. */
  async accept({ type, created, livemode, data: { object } }: Stripe.Event): Promise<void> {
    // With the secret of the test endpoint next to live keys, events of tests arrive and no live ones. They must not look like a webhook that works.
    if (livemode !== (this.id === 'live')) return
    const objectId = 'id' in object && typeof object.id === 'string' ? object.id : null
    const isCheck = object.object === 'payment_intent' && object.metadata.purpose === CHECK_PURPOSE
    // A shop with test keys and without a secret takes events from anybody. A time in the far future would hide for ever that events are missing.
    const eventCreated = new Date(Math.min(toDate(created).getTime(), Date.now() + CLOCK_TOLERANCE))
    await this.database.stripeStatus.updateOne({ _id: this.id }, {
      $set: { 'accepted.type': type, 'accepted.objectId': objectId, ...(isCheck && { check: { paymentIntentId: object.id, at: new Date() } }) },
      $max: { 'accepted.at': new Date(), 'accepted.eventCreated': eventCreated },
    }, { upsert: true })
  }

  async refuse(reason: WebhookRefusal, type: string): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: this.id }, { $set: { refused: { at: new Date(), reason, type } } }, { upsert: true })
  }

  async setMissed(eventCreated: Date): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: this.id }, { $set: { missedAt: eventCreated } }, { upsert: true })
  }

  async setCaughtUp(until: Date): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: this.id }, { $set: { caughtUpTo: until }, $min: { watchedSince: until } }, { upsert: true })
    await this.database.stripeStatus.deleteOne({ _id: BEFORE })
  }

  /** Makes the document for `claimAlert`. Not in its transaction, where two servers could stand in each other's way. */
  async prepare(): Promise<void> {
    await this.database.stripeStatus.updateOne({ _id: this.id }, { $setOnInsert: {} }, { upsert: true })
  }

  /** Returns true once a day for each kind of problem, for one server. Whatever it is for belongs in the same transaction. Call `prepare` before it. */
  async claimAlert(kind: EventProblem['kind'], session: ClientSession): Promise<boolean> {
    const field = `alerted.${kind}`
    const isDue = { $or: [{ [field]: { $exists: false } }, { [field]: { $lte: new Date(Date.now() - DAY) } }] }
    const { modifiedCount } = await this.database.stripeStatus.updateOne({ _id: this.id, ...isDue }, { $set: { [field]: new Date() } }, { session })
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
