import { join } from 'node:path'

/** Everything that the tests take from the server, so that a file that moves is changed only here. */
export { openCache } from '../../../backend/src/cache/cache.ts'
export { readConfig } from '../../../backend/src/config.ts'
export { Database } from '../../../backend/src/database/database.ts'
export type { OrderDocument, PolicyVersionDocument } from '../../../backend/src/database/documents.ts'
export { createLog } from '../../../backend/src/log.ts'
export { createServices, type Services } from '../../../backend/src/services.ts'
export { openFileStore } from '../../../backend/src/storage/fileStore.ts'
export { startMongo } from '../../../backend/tests/support/mongo.ts'
export { StripeStandIn, WEBHOOK_SECRET } from '../../../backend/tests/support/stripeStandIn.ts'

const root = join(import.meta.dirname, '../../..')
/** The built server. It also sends the built pages. */
export const SERVER = join(root, 'backend/dist/main.js')
export const PICTURE = join(root, 'backend/seed/images/film-camera.jpg')
