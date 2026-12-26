import { POLICY_SLUGS, POLICY_TITLES } from '@webshop/shared'
import { useConfig, usePolicyVersions, useUser } from '../api/queries.ts'
import { listCountries, useShippingCost } from '../lib/format.ts'
import { TextLink } from '../ui/controls.tsx'
import { HEADING } from '../ui/styles.ts'

/** Up to this many, the countries are named. All of them are on the page about payment and shipping. */
const MAX_NAMED_COUNTRIES = 12

/** What everybody wants to know before they buy: from the settings of the shop, and the pages that its admins have written. */
export function Footer() {
  const { name, countries, taxPercent } = useConfig()
  const shipping = useShippingCost()
  const user = useUser()
  const policies = usePolicyVersions()
  const links: [to: string, text: string][] = [
    ['/', 'All products'], ['/cart', 'Your cart'], user ? ['/orders', 'Your orders'] : ['/login', 'Sign in'], ['/payment-and-shipping', 'Payment and shipping'],
    // The words of Article 11a of Directive 2011/83/EU. The link has to be on every page.
    ['/withdraw', 'Withdraw from contract here'],
  ]
  const policyLinks = POLICY_SLUGS.filter((slug) => policies[slug]).map((slug): [string, string] => [`/${slug}`, POLICY_TITLES[slug]])
  return (
    <footer className="border-t border-line bg-sunken">
      <div className="mx-auto grid max-w-6xl gap-x-10 gap-y-7 px-4 py-9 text-sm sm:grid-cols-[1fr_1.5fr_auto]">
        <div className="min-w-0">
          <h2 className={`${HEADING} [overflow-wrap:anywhere]`}>{name}</h2>
          {taxPercent > 0 && <p className="mt-2 text-muted">All prices include tax.</p>}
        </div>
        <div className="min-w-0">
          <h2 className={HEADING}>Shipping</h2>
          <p className="mt-2 text-muted">{shipping}</p>
          <p className="mt-1 text-muted">
            {countries.length > MAX_NAMED_COUNTRIES ? `We ship to ${countries.length} countries.` : `We ship to ${listCountries(countries)}.`}
          </p>
        </div>
        <nav aria-label="Footer" className="flex gap-x-10 sm:-mt-1">
          {[links, policyLinks].map((list, i) => list.length > 0 && (
            <ul key={i}>
              {list.map(([to, text]) => <li key={to}><TextLink to={to} className="inline-flex min-h-8 items-center pointer-coarse:min-h-11">{text}</TextLink></li>)}
            </ul>
          ))}
        </nav>
      </div>
    </footer>
  )
}
