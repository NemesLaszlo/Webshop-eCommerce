import { ORDER_POLICY_SLUGS, POLICY_TITLES, type OrderPoliciesDTO, type PolicySlug } from '@webshop/shared'
import type { PolicyVersionDocument } from '../../models/policies/policyVersion.document.ts'

/** In UTC, because the server does not know where the customer is. */
export const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

export const linkTo = (slug: PolicySlug, version: number, publicUrl: URL): string => new URL(`/${slug}?version=${version}`, publicUrl).href

/**
 * The paragraphs of an email with the texts that an order was placed under. The whole text and not only a link, because a page can change
 * or disappear, and an email stays with the customer. The marks stay as the admin typed them; they read well in plain text.
 */
export const policyParagraphs = (pages: PolicyVersionDocument[], publicUrl: URL): string[] =>
  pages.flatMap(({ slug, version, text, publishedAt }) => [
    `${POLICY_TITLES[slug]}, version of ${dateFormat.format(publishedAt)}:`,
    text,
    `This version in the shop: ${linkTo(slug, version, publicUrl)}`,
  ])

/** What is left when the texts could not be read. The order knows its versions, so this needs nothing else. */
export const policyLinks = (policies: OrderPoliciesDTO | null | undefined, publicUrl: URL): string[] =>
  ORDER_POLICY_SLUGS.flatMap((slug) => {
    const version = policies?.[slug]
    return version ? [`${POLICY_TITLES[slug]} of this order: ${linkTo(slug, version, publicUrl)}`] : []
  })
