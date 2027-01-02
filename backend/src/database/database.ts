import {
  MongoClient, MongoError, MongoNetworkError, MongoServerError, MongoServerSelectionError, type ClientSession, type Collection, type ConnectionClosedEvent, type Db,
} from 'mongodb'
import type { Logger } from '../log.ts'
import type { EmailLinkDocument } from '../models/accounts/emailLink.document.ts'
import type { PasswordResetDocument } from '../models/accounts/passwordReset.document.ts'
import type { SessionDocument } from '../models/accounts/session.document.ts'
import type { UserDocument } from '../models/accounts/user.document.ts'
import type { ImageDocument } from '../models/catalog/image.document.ts'
import type { ProductDocument } from '../models/catalog/product.document.ts'
import type { ReviewDocument } from '../models/catalog/review.document.ts'
import type { UploadDocument } from '../models/catalog/upload.document.ts'
import type { CounterDocument } from '../models/database/counter.document.ts'
import type { MigrationDocument } from '../models/database/migration.document.ts'
import type { JobLeaseDocument } from '../models/jobs/jobLease.document.ts'
import type { LimitDocument } from '../models/limits/limit.document.ts'
import type { MailDocument } from '../models/mail/mail.document.ts'
import type { OrderDocument } from '../models/orders/order.document.ts'
import type { StripeStatusDocument } from '../models/payments/stripeStatus.document.ts'
import type { PolicyVersionDocument } from '../models/policies/policyVersion.document.ts'

/**
 * The collections with their types, and transactions. What is stored is in `models/`. Fields that can be empty are null and not missing, so that a
 * query for them finds every document.
 */
export class Database {
  readonly db: Db
  readonly users: Collection<UserDocument>
  readonly sessions: Collection<SessionDocument>
  readonly passwordResets: Collection<PasswordResetDocument>
  readonly emailLinks: Collection<EmailLinkDocument>
  readonly products: Collection<ProductDocument>
  readonly images: Collection<ImageDocument>
  readonly uploads: Collection<UploadDocument>
  readonly reviews: Collection<ReviewDocument>
  readonly orders: Collection<OrderDocument>
  readonly policyVersions: Collection<PolicyVersionDocument>
  readonly mails: Collection<MailDocument>
  readonly counters: Collection<CounterDocument>
  readonly limits: Collection<LimitDocument>
  readonly jobLeases: Collection<JobLeaseDocument>
  readonly stripeStatus: Collection<StripeStatusDocument>
  readonly migrations: Collection<MigrationDocument>
  private readonly client: MongoClient

  private constructor(client: MongoClient) {
    this.client = client
    this.db = client.db()
    this.users = this.db.collection('users')
    this.sessions = this.db.collection('sessions')
    this.passwordResets = this.db.collection('passwordResets')
    this.emailLinks = this.db.collection('emailLinks')
    this.products = this.db.collection('products')
    this.images = this.db.collection('images')
    this.uploads = this.db.collection('uploads')
    this.reviews = this.db.collection('reviews')
    this.orders = this.db.collection('orders')
    this.policyVersions = this.db.collection('policyVersions')
    this.mails = this.db.collection('mails')
    this.counters = this.db.collection('counters')
    this.limits = this.db.collection('limits')
    this.jobLeases = this.db.collection('jobLeases')
    this.stripeStatus = this.db.collection('stripeStatus')
    this.migrations = this.db.collection('migrations')
  }

  static async connect(uri: string, log: Logger): Promise<Database> {
    const client = new MongoClient(uri, {
      appName: 'webshop',
      serverSelectionTimeoutMS: 10_000,
      // A new connection that gets no answer holds up a request this long, before the driver tries again. Its default is 30 seconds.
      connectTimeoutMS: 5_000,
      // An order that was confirmed to a customer must survive the loss of a server.
      writeConcern: { w: 'majority' },
      ignoreUndefined: true,
    })
    // The driver keeps the error in the event, but not in its types. Without one, a connection that worked was closed: when the database
    // stops, that happens to all of them at once, and the requests report it. The message of the error can hold the address.
    client.on('connectionClosed', ({ connectionId, error }: ConnectionClosedEvent & { error?: Error | null }) => {
      if (error) log.warn({ error: error.name, connectionId }, 'A new connection to the database failed')
    })
    await client.connect()
    return new Database(client)
  }

  /**
   * Runs `work` completely or not at all. The driver calls it again when another transaction changed the same documents, so it may
   * only use the database, with the given session. Calls to Stripe do not belong here.
   */
  transaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) => session.withTransaction(() => work(session), { readConcern: { level: 'snapshot' } }))
  }

  /**
   * Makes transactions that take the same lock wait for each other. It is needed when a rule spans documents that the transaction
   * only reads, because then the database sees no conflict.
   */
  async lock(name: string, session: ClientSession): Promise<void> {
    await this.counters.updateOne({ _id: `lock:${name}` }, { $inc: { value: 1 } }, { upsert: true, session })
  }

  /**
   * Fails when the database does not answer within 3 seconds, so before the health check of the Dockerfile gives up. The driver then
   * closes the connection that was silent, and the next ping opens another one.
   */
  async ping(): Promise<void> {
    await this.db.command({ ping: 1 }, { signal: AbortSignal.timeout(3_000) })
  }

  async close(): Promise<void> {
    await this.client.close()
  }
}

/** Whether the database did not answer or was busy, so that the same work can succeed later. The driver has tried it again already. */
export const isDatabaseAway = (error: unknown): boolean =>
  error instanceof MongoNetworkError || error instanceof MongoServerSelectionError
  || (error instanceof MongoError && ['TransientTransactionError', 'UnknownTransactionCommitResult', 'RetryableWriteError'].some((label) => error.hasErrorLabel(label)))

export const isDuplicateKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000
