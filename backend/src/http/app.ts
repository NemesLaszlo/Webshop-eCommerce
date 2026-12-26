import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { api, type ShopConfigDTO } from '@webshop/shared'
import express, { type Express } from 'express'
import helmet from 'helmet'
import { pinoHttp } from 'pino-http'
import { addAccountEndpoints } from '../accounts/account.controller.ts'
import { addCatalogEndpoints } from '../catalog/catalog.controller.ts'
import { createImageRouter, createImageUploadRouter } from '../catalog/image.router.ts'
import type { Config } from '../config.ts'
import type { Database } from '../database/database.ts'
import { Errors } from '../errors.ts'
import type { Logger } from '../log.ts'
import { addOrderEndpoints } from '../orders/order.controller.ts'
import { createWebhookRouter } from '../orders/webhook.router.ts'
import type { Services } from '../services.ts'
import { addPolicyEndpoints } from '../shop/policy.controller.ts'
import { ApiRouter } from './apiRouter.ts'
import { createErrorHandler } from './errorHandler.ts'
import { createOpenApi } from './openapi.ts'
import { createOriginCheck } from './originCheck.ts'

interface Options {
  database: Database
  config: Config
  services: Services
  log: Logger
  /** The folder of the built web client. Without one, only the API is served. */
  webRoot?: string
}

/** Puts the server together. The order of the steps matters, so all of them are here. */
export function createApp({ database, config, services, log, webRoot }: Options): Express {
  const app = express()
  app.set('trust proxy', config.trustProxy)
  app.disable('x-powered-by')

  app.get('/health/live', (_req, res) => void res.json({ status: 'ok' }))
  app.get('/health/ready', async (_req, res) => {
    try {
      await database.ping()
      res.json({ status: 'ok' })
    } catch (error) {
      log.error({ err: error }, 'The database does not answer')
      res.status(503).json({ status: 'unavailable' })
    }
  })

  app.use(pinoHttp({
    logger: log,
    genReqId: () => crypto.randomUUID(),
    // Pictures and scripts would fill the log.
    autoLogging: { ignore: (req) => !req.url?.startsWith('/api/') || req.url.startsWith('/api/images/') },
    customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : 'info'),
    serializers: {
      // Without the query: what an admin searches for is the name or the address of a customer.
      req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, path: req.url.replace(/\?.*/s, '') }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
  }))
  app.use(createSecurityHeaders(config.publicUrl))

  // Before the check of the origin and the JSON parser: Stripe is no browser, and its signature needs the raw body.
  app.use(createWebhookRouter(services, log))

  app.use(createImageRouter(services))
  app.use('/api', createOriginCheck(config.publicUrl), services.sessions.middleware)
  app.use(createImageUploadRouter(services, config.pictures))
  app.use('/api', express.json({ limit: '100kb' }))

  const router = new ApiRouter()
  router.handle(api.shop.config, async () => toShopConfig(config))
  addAccountEndpoints(router, services)
  addCatalogEndpoints(router, services)
  addOrderEndpoints(router, services)
  addPolicyEndpoints(router, services)
  app.use(router.router)

  const openApi = createOpenApi(config.shop.name, services.sessions.cookieName)
  app.get('/api/openapi.json', (_req, res) => void res.json(openApi))
  app.use('/api', () => {
    throw Errors.notFound()
  })

  if (webRoot && existsSync(webRoot)) addWebClient(app, webRoot)
  app.use(() => {
    throw Errors.notFound()
  })
  app.use(createErrorHandler(log))
  return app
}

/** What everybody may know about the settings. */
function toShopConfig({ shop, pictures, accounts, limits, stripe }: Config): ShopConfigDTO {
  const { name, currency, countries, shippingFee, freeShippingFrom, taxPercent, keepOrderDataYears, reservationMinutes, lowStock } = shop
  return {
    name, currency, countries, shippingFee, freeShippingFrom, taxPercent, keepOrderDataYears, reservationMinutes, lowStock,
    // Rounded so that nobody is promised too much: a link lasts at least that long, and after the time of the limit there is a new email.
    resetLinkMinutes: Math.floor(accounts.resetLinkLifetime / 60_000),
    emailLinkMinutes: Math.floor(accounts.emailLinkLifetime / 60_000),
    mailboxLimit: { count: limits.emailLinkMailbox.limit, minutes: Math.ceil(limits.emailLinkMailbox.window / 60_000) },
    pictureMaxMb: pictures.maxMb,
    pictureMaxMegapixels: pictures.maxMegapixels,
    picturesPerProduct: pictures.perProduct,
    stripePublishableKey: stripe.publishableKey,
  }
}

/** What the pages may load. Stripe needs its script and its frames, everything else comes from the shop itself. */
function createSecurityHeaders(publicUrl: URL) {
  const isHttps = publicUrl.protocol === 'https:'
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://js.stripe.com', 'https://*.js.stripe.com'],
        frameSrc: ['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'],
        connectSrc: ["'self'", 'https://api.stripe.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.stripe.com'],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(isHttps && { upgradeInsecureRequests: [] }),
      },
    },
    strictTransportSecurity: isHttps && { maxAge: 31_536_000, includeSubDomains: false },
    // Some banks open a window of their own for the approval and report back through it.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
}

/** The files of the web client. Every other address gets the start page, and the router in the browser takes over. */
function addWebClient(app: Express, webRoot: string): void {
  // The names of these files contain a hash of their content, so they never change.
  app.use('/assets', express.static(join(webRoot, 'assets'), { immutable: true, maxAge: '1y', index: false }))
  // A script that is missing must not become the start page.
  app.use('/assets', () => {
    throw Errors.notFound()
  })
  app.use(express.static(webRoot, { index: false, maxAge: '1h' }))
  // Read once: it is sent for every address, and it changes only with a new version of the server.
  const startPage = readFileSync(join(webRoot, 'index.html'), 'utf8')
  app.get('/{*path}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.type('html').send(startPage)
  })
}
