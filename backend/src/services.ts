import { AccountService } from './accounts/account.service.ts'
import { EmailLinkService } from './accounts/emailLink.service.ts'
import { SessionService } from './accounts/session.service.ts'
import { UserService } from './accounts/user.service.ts'
import type { Cache } from './cache/cache.ts'
import { CatalogCache } from './catalog/catalogCache.ts'
import { CatalogService } from './catalog/catalog.service.ts'
import { ImageService } from './catalog/image.service.ts'
import { ProductService } from './catalog/product.service.ts'
import { ReviewService } from './catalog/review.service.ts'
import type { Config } from './config.ts'
import type { Database } from './database/database.ts'
import type { Job } from './jobs/jobRunner.ts'
import type { Logger } from './log.ts'
import { AlertService } from './mail/alert.service.ts'
import { MailService } from './mail/mail.service.ts'
import { MailTemplates } from './mail/templates.ts'
import { AdminPaymentService } from './orders/adminPayment.service.ts'
import { DisputeService } from './orders/dispute.service.ts'
import { EventCatchUpService } from './orders/eventCatchUp.service.ts'
import { OldOrderService } from './orders/oldOrder.service.ts'
import { OrderService } from './orders/order.service.ts'
import { OrderStore } from './orders/order.store.ts'
import { OverviewService } from './orders/overview.service.ts'
import { PaymentService } from './orders/payment.service.ts'
import { RefundService } from './orders/refund.service.ts'
import { StripeCheck } from './orders/stripeCheck.ts'
import { StripeGateway } from './orders/stripe.gateway.ts'
import { StripeStatus } from './orders/stripeStatus.ts'
import { TestOrderService } from './orders/testOrder.service.ts'
import { WithdrawalService } from './orders/withdrawal.service.ts'
import { PolicyService } from './shop/policy.service.ts'
import { RateLimiter } from './shop/rateLimiter.ts'
import type { FileStore } from './storage/fileStore.ts'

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
  const catalogCache = new CatalogCache(cache, config.cache.catalogLifetime)
  const products = new ProductService({ database, images, cache: catalogCache, shop, pictures })
  const catalog = new CatalogService(database, catalogCache)
  const reviews = new ReviewService(database, users, catalogCache)

  return {
    accounts, adminPayments, alerts, catalog, emailLinks, eventCatchUp, gateway, images, mails, oldOrders, orders, overview, payments, policies, products, refunds, reviews,
    sessions, store, stripeCheck, stripeStatus, testOrders, users, withdrawals,
  }
}

/** What happens without a request. Every job can run twice or stop in the middle without harm. */
export const createJobs = ({ eventCatchUp, images, mails, oldOrders, payments, refunds }: Services): Job[] => [
  { name: 'send-mails', everySeconds: 5, run: () => mails.sendQueued() },
  { name: 'close-expired-orders', everySeconds: 60, run: () => payments.closeExpired() },
  { name: 'finish-refunds', everySeconds: 60, run: () => refunds.finishPending() },
  { name: 'catch-up-events', everySeconds: 15 * 60, run: () => eventCatchUp.run() },
  { name: 'delete-unused-images', everySeconds: 6 * 60 * 60, run: () => images.deleteUnused() },
  { name: 'remove-old-order-data', everySeconds: 6 * 60 * 60, run: () => oldOrders.removePersonalData() },
]
