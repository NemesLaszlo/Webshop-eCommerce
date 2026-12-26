import { MongoClient, MongoError, MongoNetworkError, MongoServerError, MongoServerSelectionError, type ClientSession, type Collection, type Db } from 'mongodb'
import type {
  CounterDocument, EmailLinkDocument, ImageDocument, JobLeaseDocument, LimitDocument, MailDocument, MigrationDocument, OrderDocument, PasswordResetDocument,
  ProductDocument, ReviewDocument, SessionDocument, StripeStatusDocument, UserDocument,
} from './documents.ts'

/** The collections with their types, and transactions. */
export class Database {
  readonly db: Db
  readonly users: Collection<UserDocument>
  readonly sessions: Collection<SessionDocument>
  readonly passwordResets: Collection<PasswordResetDocument>
  readonly emailLinks: Collection<EmailLinkDocument>
  readonly products: Collection<ProductDocument>
  readonly images: Collection<ImageDocument>
  readonly reviews: Collection<ReviewDocument>
  readonly orders: Collection<OrderDocument>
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
    this.reviews = this.db.collection('reviews')
    this.orders = this.db.collection('orders')
    this.mails = this.db.collection('mails')
    this.counters = this.db.collection('counters')
    this.limits = this.db.collection('limits')
    this.jobLeases = this.db.collection('jobLeases')
    this.stripeStatus = this.db.collection('stripeStatus')
    this.migrations = this.db.collection('migrations')
  }

  static async connect(uri: string): Promise<Database> {
    const client = new MongoClient(uri, {
      appName: 'webshop',
      serverSelectionTimeoutMS: 10_000,
      // An order that was confirmed to a customer must survive the loss of a server.
      writeConcern: { w: 'majority' },
      ignoreUndefined: true,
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

  async ping(): Promise<void> {
    await this.db.command({ ping: 1 }, { timeoutMS: 3_000 })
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
