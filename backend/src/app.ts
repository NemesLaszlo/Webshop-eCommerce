import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Express } from 'express'
import { pinoHttp } from 'pino-http'
import type { Config } from './config.ts'
import { addAccountEndpoints } from './controllers/account.controller.ts'
import { ApiRouter } from './controllers/apiRouter.ts'
import { addCatalogEndpoints } from './controllers/catalog.controller.ts'
import { createImageRouter, createImageUploadRouter } from './controllers/image.router.ts'
import { createOpenApi } from './controllers/openapi.ts'
import { addOrderEndpoints } from './controllers/order.controller.ts'
import { addOverviewEndpoints } from './controllers/overview.controller.ts'
import { addPaymentEndpoints } from './controllers/payment.controller.ts'
import { addPolicyEndpoints } from './controllers/policy.controller.ts'
import { addShopEndpoints } from './controllers/shop.controller.ts'
import { createWebhookRouter } from './controllers/webhook.router.ts'
import type { Database } from './database/database.ts'
import { Errors } from './errors.ts'
import type { Logger } from './log.ts'
import { createErrorHandler } from './middlewares/errorHandler.ts'
import { createOriginCheck } from './middlewares/originCheck.ts'
import { createSecurityHeaders } from './middlewares/securityHeaders.ts'
import type { Services } from './services.ts'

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
  addShopEndpoints(router, config)
  addAccountEndpoints(router, services)
  addCatalogEndpoints(router, services)
  addOrderEndpoints(router, services)
  addPaymentEndpoints(router, services)
  addOverviewEndpoints(router, services)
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
