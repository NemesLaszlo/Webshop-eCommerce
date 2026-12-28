import { join } from 'node:path'

/** Everything that the tests take from the server, so that a file that moves is changed only here. */
export { readConfig } from '../../../backend/src/config.ts'
export { Database } from '../../../backend/src/database/database.ts'
export { createLog } from '../../../backend/src/log.ts'
export type { OrderDocument } from '../../../backend/src/models/orders/order.document.ts'
export type { PolicyVersionDocument } from '../../../backend/src/models/policies/policyVersion.document.ts'
export { createServices, type Services } from '../../../backend/src/services.ts'
export { openCache } from '../../../backend/src/services/cache/cache.ts'
export { openFileStore } from '../../../backend/src/services/storage/fileStore.ts'
export { startMongo } from '../../../backend/tests/support/mongo.ts'
export { StripeStandIn, WEBHOOK_SECRET } from '../../../backend/tests/support/stripeStandIn.ts'

const root = join(import.meta.dirname, '../../..')
/** The built server. It also sends the built pages. */
export const SERVER = join(root, 'backend/dist/main.js')
export const PICTURE = join(root, 'backend/seed/images/film-camera.jpg')
