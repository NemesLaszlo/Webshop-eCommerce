import type { PolicyVersionDocument } from './app.ts'

/**
 * The shop of the tests has Terms and Returns from the start, and nobody publishes them during a run: an order names their versions, so a new
 * one would disturb every checkout that another test has open. Contact and Privacy are empty, each for one test in policies.spec.ts.
 */
const page = (slug: PolicyVersionDocument['slug'], version: number, text: string): Omit<PolicyVersionDocument, '_id'> =>
  ({ slug, version, text, isDemo: false, publishedAt: new Date(`2026-0${version}-15T12:00:00Z`), publishedBy: 'Olga Owner' })

export const PAGES = [
  page('terms', 1, 'These were our first terms.'),
  page('terms', 2, `# Your order\nYou place an order with **the button** at the checkout.\n\n## Prices\n- in euros\n- with tax\n\nAveryveryverylongwordwithoutanyspaces${'init'.repeat(20)}\nhttps://example.com/${'terms'.repeat(30)}`),
  page('returns', 1, '# Returns by post\nWrite to returns@example.com within 14 days.'),
]
export const CURRENT = { terms: 2, returns: 1 }
