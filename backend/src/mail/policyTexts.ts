import { POLICY_TITLES } from '@webshop/shared'
import type { PolicyVersionDocument } from '../database/documents.ts'

/** In UTC, because the server does not know where the customer is. */
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

/**
 * The paragraphs of an email with the texts that an order was placed under. The whole text and not only a link, because a page can change
 * or disappear, and an email stays with the customer. The marks stay as the admin typed them; they read well in plain text.
 */
export const policyParagraphs = (pages: PolicyVersionDocument[], publicUrl: URL): string[] =>
  pages.flatMap(({ slug, version, text, publishedAt }) => [
    `${POLICY_TITLES[slug]}, version of ${dateFormat.format(publishedAt)}:`,
    text,
    `This version in the shop: ${new URL(`/${slug}?version=${version}`, publicUrl).href}`,
  ])
