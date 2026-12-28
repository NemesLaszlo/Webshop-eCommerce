import { POLICY_TITLES, type PolicySlug } from '@webshop/shared'
import { OutsideLink } from '../../ui/controls.tsx'

const PolicyLink = ({ slug }: { slug: PolicySlug }) => <OutsideLink href={`/${slug}`}>{POLICY_TITLES[slug]}</OutsideLink>

/** What a customer agrees to with the button below it, from the pages that exist. The links open in a new tab, so that the typed address is not lost. */
export function PolicyLine({ versions: { terms, returns, privacy } }: { versions: Partial<Record<PolicySlug, number>> }) {
  if (!terms && !returns && !privacy) return null
  return (
    <p className="mb-3 text-sm text-muted">
      {terms && <>By ordering, you accept our <PolicyLink slug="terms" />. </>}
      {(returns || privacy) && <>Please also read: {returns && <PolicyLink slug="returns" />}{returns && privacy && ', '}{privacy && <PolicyLink slug="privacy" />}.</>}
    </p>
  )
}
