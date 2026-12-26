import type { AdminPolicyDTO, AdminPolicySummaryDTO, PolicyDTO, PolicySlug, PolicySummaryDTO } from '@webshop/shared'
import type { PolicyVersionDocument } from '../database/documents.ts'

export const toPolicySummaryDTO = ({ slug, version, publishedAt }: PolicyVersionDocument): PolicySummaryDTO =>
  ({ slug, version, publishedAt: publishedAt.toISOString() })

export const toPolicyDTO = (page: PolicyVersionDocument, isCurrent: boolean): PolicyDTO => ({ ...toPolicySummaryDTO(page), text: page.text, isCurrent })

/** Null stands for a page that nobody has ever published. */
export const toAdminPolicyDTO = (slug: PolicySlug, page: PolicyVersionDocument | null): AdminPolicyDTO => page
  ? { ...toPolicySummaryDTO(page), text: page.text, isDemo: page.isDemo, publishedBy: page.publishedBy }
  : { slug, version: 0, text: '', isDemo: false, publishedAt: null, publishedBy: null }

export const toAdminPolicySummaryDTO = (slug: PolicySlug, page: PolicyVersionDocument | null): AdminPolicySummaryDTO => {
  const { text, ...summary } = toAdminPolicyDTO(slug, page)
  return { ...summary, hasText: text !== '' }
}
