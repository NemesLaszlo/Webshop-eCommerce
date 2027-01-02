import type { Config } from './config.ts'
import type { Database } from './database/database.ts'
import type { Logger } from './log.ts'
import { AccountService } from './services/accounts/account.service.ts'
import { EmailLinkService } from './services/accounts/emailLink.service.ts'
import { SessionService } from './services/accounts/session.service.ts'
import { UserService } from './services/accounts/user.service.ts'
import type { Cache } from './services/cache/cache.ts'
import { CatalogCache } from './services/catalog/catalogCache.ts'
import { CatalogService } from './services/catalog/catalog.service.ts'
import { ImageService } from './services/catalog/image.service.ts'
import { ProductService } from './services/catalog/product.service.ts'
import { ReviewService } from './services/catalog/review.service.ts'
import { UploadService } from './services/catalog/upload.service.ts'
import type { Job } from './services/jobs/jobRunner.ts'
import { RateLimiter } from './services/limits/rateLimiter.ts'
import { AlertService } from './services/mail/alert.service.ts'
import { MailService } from './services/mail/mail.service.ts'
import { MailTemplates } from './services/mail/templates.ts'
import { OldOrderService } from './services/orders/oldOrder.service.ts'
import { OrderService } from './services/orders/order.service.ts'
import { OrderStore } from './services/orders/order.store.ts'
import { TestOrderService } from './services/orders/testOrder.service.ts'
import { WithdrawalService } from './services/orders/withdrawal.service.ts'
import { OverviewService } from './services/overview/overview.service.ts'
import { AdminPaymentService } from './services/payments/adminPayment.service.ts'
import { DisputeService } from './services/payments/dispute.service.ts'
import { EventCatchUpService } from './services/payments/eventCatchUp.service.ts'
import { PaymentService } from './services/payments/payment.service.ts'
import { RefundService } from './services/payments/refund.service.ts'
import { StripeCheck } from './services/payments/stripeCheck.ts'
import { StripeGateway } from './services/payments/stripe.gateway.ts'
import { StripeStatus } from './services/payments/stripeStatus.ts'
import { PolicyService } from './services/policies/policy.service.ts'
import type { FileStore } from './services/storage/fileStore.ts'

interface Parts {
  database: Database
  files: FileStore
  cache: Cache
  config: Config
  log: Logger
}

export type Services = ReturnType<typeof createServices>

/** Builds every service once and hands each one what it needs. This is the only place that knows how they fit together. */
export function createServices({ database, files, cache, config, log }: Parts) {
  const { publicUrl, shop, pictures, accounts: accountSettings } = config
  const limiter = new RateLimiter(database, config.limits)
  const templates = new MailTemplates({ publicUrl, shopName: shop.name, settings: accountSettings })
  const mails = new MailService(database, config.mail, log)
  const policies = new PolicyService(database, config.isOnline)
  const gateway = new StripeGateway(config.stripe, shop.name)
  const stripeStatus = new StripeStatus(database, gateway.isLive)
  const alerts = new AlertService({ database, mails, templates, stripeStatus, address: shop.alertEmail })

  const sessions = new SessionService(database, publicUrl, accountSettings)
  const users = new UserService(database, sessions)

  const store = new OrderStore(database)
  const disputes = new DisputeService(store, gateway, log)
  const refunds = new RefundService({ database, store, gateway, disputes, alerts, mails, templates, log })
  const payments = new PaymentService({ database, store, gateway, disputes, refunds, policies, alerts, mails, templates, limiter, log })
  const eventCatchUp = new EventCatchUpService({ database, gateway, payments, stripeStatus, alerts, isOnline: config.isOnline, log })
  const adminPayments = new AdminPaymentService({ store, gateway, disputes, limiter, log })
  const orders = new OrderService({ database, shop, store, payments, policies, users, mails, templates, limiter, isLive: gateway.isLive, log })
  const withdrawals = new WithdrawalService({ database, store, alerts, mails, templates, limiter })
  const oldOrders = new OldOrderService({ database, shop, store, log })
  const testOrders = new TestOrderService({ database, gateway, payments, store })
  const stripeCheck = new StripeCheck({ gateway, stripeStatus, secretKey: config.stripe.secretKey, publicUrl, currency: shop.currency })
  const overview = new OverviewService(database, shop, policies, stripeStatus, gateway.isLive)

  const emailLinks = new EmailLinkService({ database, mails, templates, limiter, settings: accountSettings })
  const accounts = new AccountService({ database, sessions, users, emailLinks, payments, mails, templates, limiter, settings: accountSettings })

  const images = new ImageService(database, files, pictures)
  const uploads = new UploadService({ database, files, images, settings: pictures })
  const catalogCache = new CatalogCache(cache, config.cache.catalogLifetime)
  const products = new ProductService({ database, images, cache: catalogCache, shop, pictures })
  const catalog = new CatalogService(database, catalogCache)
  const reviews = new ReviewService(database, users, catalogCache)

  return {
    accounts, adminPayments, alerts, catalog, emailLinks, eventCatchUp, gateway, images, mails, oldOrders, orders, overview, payments, policies, products, refunds, reviews,
    sessions, store, stripeCheck, stripeStatus, testOrders, uploads, users, withdrawals,
  }
}

/** What happens without a request. Every job can run twice or stop in the middle without harm. */
export const createJobs = ({ eventCatchUp, images, mails, oldOrders, payments, refunds, uploads }: Services): Job[] => [
  { name: 'send-mails', everySeconds: 5, run: () => mails.sendQueued() },
  { name: 'close-expired-orders', everySeconds: 60, run: () => payments.closeExpired() },
  { name: 'finish-refunds', everySeconds: 60, run: () => refunds.finishPending() },
  { name: 'catch-up-events', everySeconds: 15 * 60, run: () => eventCatchUp.run() },
  { name: 'delete-unused-images', everySeconds: 6 * 60 * 60, run: () => images.deleteUnused() },
  { name: 'delete-old-uploads', everySeconds: 6 * 60 * 60, run: () => uploads.deleteOld() },
  { name: 'remove-old-order-data', everySeconds: 6 * 60 * 60, run: () => oldOrders.removePersonalData() },
]
