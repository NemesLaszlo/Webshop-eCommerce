import type { AdminPolicyDTO, AdminPolicySummaryDTO, PolicyDTO, PolicySlug, PolicySummaryDTO } from '@webshop/shared'
import type { PolicyVersionDocument } from './policyVersion.document.ts'

/** A version without its text, which can be long. */
export type PolicyHead = Omit<PolicyVersionDocument, 'text'> & { hasText: boolean }

export const toPolicySummaryDTO = ({ slug, version, publishedAt }: Omit<PolicyVersionDocument, 'text'>): PolicySummaryDTO =>
  ({ slug, version, publishedAt: publishedAt.toISOString() })

export const toPolicyDTO = (page: PolicyVersionDocument, isCurrent: boolean): PolicyDTO => ({ ...toPolicySummaryDTO(page), text: page.text, isCurrent })

const neverPublished = (slug: PolicySlug) => ({ slug, version: 0, isDemo: false, publishedAt: null, publishedBy: null })

/** Null stands for a page that nobody has ever published. */
export const toAdminPolicyDTO = (slug: PolicySlug, page: PolicyVersionDocument | null): AdminPolicyDTO => page
  ? { ...toPolicySummaryDTO(page), text: page.text, isDemo: page.isDemo, publishedBy: page.publishedBy }
  : { ...neverPublished(slug), text: '' }

export const toAdminPolicySummaryDTO = (slug: PolicySlug, page: PolicyHead | null): AdminPolicySummaryDTO => page
  ? { ...toPolicySummaryDTO(page), hasText: page.hasText, isDemo: page.isDemo, publishedBy: page.publishedBy }
  : { ...neverPublished(slug), hasText: false }
