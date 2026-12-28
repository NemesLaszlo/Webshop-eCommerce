import { z } from 'zod'
import { atMost, dateSchema } from '../common.ts'

/** The pages that the admins of a shop write themselves. Each has its own address, such as `/terms`. */
export const POLICY_SLUGS = ['contact', 'terms', 'returns', 'privacy'] as const
export type PolicySlug = (typeof POLICY_SLUGS)[number]
export const POLICY_TITLES: Record<PolicySlug, string> = { contact: 'Contact', terms: 'Terms', returns: 'Returns', privacy: 'Privacy' }

/** The pages that an order refers to. Each of their versions stays readable for good; of the others only the newest exists. */
export const ORDER_POLICY_SLUGS = ['terms', 'returns'] as const satisfies readonly PolicySlug[]
export type OrderPolicySlug = (typeof ORDER_POLICY_SLUGS)[number]

/** About ten printed pages. In most scripts such a text also stays below the 100 kB that a request may have. */
export const MAX_POLICY_LENGTH = 30_000
/** As in a field with one line, but with line breaks. */
const WITHOUT_CONTROLS = /^[\n\P{Cc}]*$/u
/** They are invisible too, and turn the direction of the text around. */
const WITHOUT_DIRECTIONS = /^[^\u202A-\u202E\u2066-\u2069]*$/u
const INVISIBLE = 'This text has invisible control characters. Paste it without formatting.'

/**
 * Text from Windows or from a word processor has other line breaks, and tabs. Nobody can see them to take them out. The preview of the editor
 * uses this too, so it shows what is saved.
 */
export const toPlainLines = (value: string): string => value.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n').replaceAll('\t', ' ')

const policyTextSchema = z.string()
  .overwrite(toPlainLines)
  .trim()
  .max(MAX_POLICY_LENGTH, atMost(MAX_POLICY_LENGTH))
  .regex(WITHOUT_CONTROLS, INVISIBLE)
  .regex(WITHOUT_DIRECTIONS, INVISIBLE)

const versionSchema = z.int().min(1)

/** A page that customers can read, without its text. */
export const policySummaryDTO = z.object({
  slug: z.enum(POLICY_SLUGS),
  version: versionSchema,
  publishedAt: dateSchema,
}).meta({ id: 'PolicySummaryDTO' })
export type PolicySummaryDTO = z.infer<typeof policySummaryDTO>

export const policyDTO = policySummaryDTO.extend({
  /** As the admin typed it. It is no HTML and must never become any. */
  text: z.string(),
  /** False for an older version of Terms or Returns. The page may have no current one, when an admin took it away. */
  isCurrent: z.boolean(),
}).meta({ id: 'PolicyDTO' })
export type PolicyDTO = z.infer<typeof policyDTO>

export const policyParams = z.object({ slug: z.enum(POLICY_SLUGS) })
export const queryPolicyDTO = z.object({
  /** The one that an order names. Without it, the current one. */
  version: z.coerce.number().int().min(1).optional(),
})
export type QueryPolicyDTO = z.infer<typeof queryPolicyDTO>

export const adminPolicySummaryDTO = z.object({
  slug: z.enum(POLICY_SLUGS),
  /** 0 when nothing was ever published. A page that was taken away keeps counting. */
  version: z.int().min(0),
  hasText: z.boolean(),
  /** A text of the demo data. Customers cannot read it while the shop is online. */
  isDemo: z.boolean(),
  /** Both null with version 0. */
  publishedAt: dateSchema.nullable(),
  publishedBy: z.string().nullable(),
}).meta({ id: 'AdminPolicySummaryDTO' })
export type AdminPolicySummaryDTO = z.infer<typeof adminPolicySummaryDTO>

/** The newest version, also when it is empty. */
export const adminPolicyDTO = adminPolicySummaryDTO.omit({ hasText: true }).extend({ text: z.string() }).meta({ id: 'AdminPolicyDTO' })
export type AdminPolicyDTO = z.infer<typeof adminPolicyDTO>

export const publishPolicyDTO = z.object({
  /** Without a default: a request that forgets it must not take the page away. Empty does that. */
  text: policyTextSchema,
  /** The version that the admin started from, or 0. When somebody else has published since, nothing is changed. */
  baseVersion: z.int().min(0),
}).meta({ id: 'PublishPolicyDTO' })
export type PublishPolicyDTO = z.infer<typeof publishPolicyDTO>

/** The versions that belong to an order. Null for a page without text. */
export const orderPoliciesDTO = z.object({
  terms: versionSchema.nullable(),
  returns: versionSchema.nullable(),
} satisfies Record<OrderPolicySlug, z.ZodType>).meta({ id: 'OrderPoliciesDTO' })
export type OrderPoliciesDTO = z.infer<typeof orderPoliciesDTO>
