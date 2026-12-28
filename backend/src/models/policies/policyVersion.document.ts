import type { PolicySlug } from '@webshop/shared'
import type { ObjectId } from 'mongodb'

/** One version of a page that admins write. It never changes. See `PolicyService`. */
export interface PolicyVersionDocument {
  _id: ObjectId
  slug: PolicySlug
  /** Counts from 1 for each page. The highest one is current. */
  version: number
  /** As it was typed. Empty when an admin took the page away. */
  text: string
  /** Comes from the demo data, so it counts as empty while the shop is online. */
  isDemo: boolean
  publishedAt: Date
  /** The name of the admin. Only admins see it. */
  publishedBy: string
}
